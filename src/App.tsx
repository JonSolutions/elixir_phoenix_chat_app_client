import React, { useState, useEffect, useRef } from 'react';
import { Socket, Presence } from 'phoenix';
import './App.css';
import UserList from './UserList';

// --- CONFIG ---
const CHUNK_SIZE = 64 * 1024; 
const API_URL = 'http://localhost:4000'; 

// --- TYPES ---
type ConnectionStatus = 'CONNECTING' | 'JOINED' | 'LEFT' | 'DISCONNECTED';

type Attachment = {
  url: string;
  type: 'image' | 'file';
  name: string;
  mimeType: string;
};

type Message = {
  id: string;
  text: string;
  attachment?: Attachment;
  sender: 'me' | 'system' | 'other';
  timestamp: Date;
  isPending?: boolean;
  uploadProgress?: number;
};

type OnlineUser = {
  user_id: string;
  onlineAt: string;
  count: number;
}

const App = () => {
  const [status, setStatus] = useState<ConnectionStatus>('CONNECTING');
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<OnlineUser[]>([]);

  const socket = useRef<Socket | null>(null);
  const channel = useRef<any>(null);
  const tempId = useRef(crypto.randomUUID()).current; 
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- HELPER: Fix Broken URLs ---
  const resolveUrl = (path: string) => {
    if (!path) return '';
    // 1. If it's a local preview (blob) or external link (http), use it as is.
    if (path.startsWith('blob:') || path.startsWith('http')) return path;

    // 2. Clean up slashes
    const baseUrl = API_URL.replace(/\/$/, ''); 
    const cleanPath = path.replace(/^\//, '');  
    return `${baseUrl}/${cleanPath}`;
  };

  const readChunkAsBase64 = (blob: Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(blob);
      reader.onload = () => {
        const result = reader.result as string;
        resolve(result.split(',')[1]); 
      };
      reader.onerror = reject;
    });
  };

  useEffect(() => {
    socket.current = new Socket(`${API_URL}/socket`, { params: { user_id: tempId } });
    socket.current.connect();

    channel.current = socket.current.channel('room:lobby', {});
    
    channel.current.join()
      .receive('ok', () => setStatus('JOINED'))
      .receive('error', () => setStatus('DISCONNECTED'));

    // --- NEW MSG HANDLER ---
    channel.current.on('new_msg', (payload: any) => {
      console.log("Server Payload Received:", payload); // DEBUG: Check console if image is missing here

      setMessages(prev => {
        const index = prev.findIndex(m => m.id === payload.id);
        
        // 1. SAFEGUARD: If server sends empty attachment, keep the local one? 
        // Ideally server shouldn't, but let's trust the server's truth mostly.
        const newMessage: Message = {
          id: payload.id || Date.now().toString(),
          text: payload.message || '',
          sender: payload.user_id === tempId ? 'me' : 'other', 
          timestamp: new Date(),
          attachment: payload.attachment, // Ensure this exists in console log
          isPending: false 
        };

        if (index !== -1) {
             // 2. SAFETY: If replacing a pending msg, ensure we don't lose the attachment
             // If for some reason server attachment is null, fallback to prev (optional safeguard)
             if (!newMessage.attachment && prev[index].attachment) {
                console.warn("Server sent empty attachment for image message. Keeping local preview.");
                newMessage.attachment = prev[index].attachment;
             }

             const updated = [...prev];
             updated[index] = newMessage;
             return updated;
        }

        return [...prev, newMessage];
      });
    });

    channel.current.on('typing', () => {
      setIsTyping(true);
      setTimeout(() => setIsTyping(false), 5000);
    });

    const presence = new Presence(channel.current);
    presence.onSync(() => {
      setOnlineUsers(presence.list((id, {metas}) => ({ user_id: id, onlineAt: metas[0].online_at, count: metas.length })));
    });

    return () => { channel.current.leave(); socket.current?.disconnect(); };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  const handleSendMessage = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!inputValue.trim() || status !== 'JOINED') return;
    
    const newId = crypto.randomUUID(); 
    
    setMessages(prev => [...prev, {
      id: newId,
      text: inputValue,
      sender: 'me',
      timestamp: new Date(),
      isPending: false 
    }]);
    
    channel.current.push('new_msg', { message: inputValue, user_id: tempId, id: newId });
    setInputValue('');
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const localBlobUrl = URL.createObjectURL(file);
    const tempMsgId = crypto.randomUUID(); 

    const pendingMsg: Message = {
      id: tempMsgId,
      text: '', 
      sender: 'me',
      timestamp: new Date(),
      isPending: true,
      uploadProgress: 0,
      attachment: {
        url: localBlobUrl,
        type: file.type.startsWith('image/') ? 'image' : 'file',
        name: file.name,
        mimeType: file.type
      }
    };

    setMessages(prev => [...prev, pendingMsg]);
    uploadFileChunks(file, tempMsgId);
    e.target.value = ''; 
  };

  const uploadFileChunks = async (file: File, msgId: string) => {
    if (!channel.current) return;

    const fileId = crypto.randomUUID();
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

    try {
      await new Promise((resolve, reject) => 
        channel.current.push("upload:start", { 
          file_id: fileId, name: file.name, size: file.size, type: file.type 
        }).receive("ok", resolve).receive("error", reject)
      );

      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE;
        const blob = file.slice(start, Math.min(start + CHUNK_SIZE, file.size));
        const chunkBase64 = await readChunkAsBase64(blob);

        await new Promise((resolve, reject) => 
          channel.current.push("upload:chunk", { file_id: fileId, chunk_index: i, data: chunkBase64 })
            .receive("ok", resolve).receive("error", reject)
        );

        const percent = Math.round(((i + 1) / totalChunks) * 100);
        setMessages(prev => prev.map(msg => 
          msg.id === msgId ? { ...msg, uploadProgress: percent } : msg
        ));
      }

      // SEND msgId SO SERVER ECHOS IT BACK
      channel.current.push("upload:finish", { 
        file_id: fileId,
        message_id: msgId, 
        caption: "" 
      });
      
    } catch (err) {
      console.error(err);
      setMessages(prev => prev.map(msg => 
        msg.id === msgId ? { ...msg, text: "Upload Failed ❌" } : msg
      ));
    }
  };

  return (
    <>
      <div className="chat-container">
        <header className="chat-header">
          <h2>Support Chat</h2>
          <div className="status-indicator">
            <span className={`status-dot ${status.toLowerCase()}`}></span>
          </div>
        </header>

        <div className="message-list">
          {messages.map((msg) => (
            <div key={msg.id} className={`message-bubble ${msg.sender} ${msg.attachment ? 'has-attachment' : ''}`}>
              
              {msg.attachment && (
                <div className="attachment-preview">
                  {msg.attachment.type === 'image' ? (
                    <div className="image-wrapper">
                      <img 
                        // FORCE RE-RENDER ON URL CHANGE
                        key={msg.attachment.url} 
                        src={resolveUrl(msg.attachment.url)} 
                        alt="attachment" 
                        className="msg-image" 
                        onError={(e) => {
                            console.error("Image failed to load:", resolveUrl(msg.attachment?.url));
                            e.currentTarget.style.display = 'none'; // Hide broken image icon if really broken
                        }}
                      />
                      {msg.isPending && (
                        <div className="image-loading-overlay">
                          <div className="spinner"></div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="file-card">
                      <span className="file-icon">📄</span>
                      <a 
                        href={resolveUrl(msg.attachment.url)} 
                        download={msg.attachment.name} 
                        className="file-link"
                      >
                        {msg.attachment.name}
                      </a>
                    </div>
                  )}
                </div>
              )}

              {msg.isPending && msg.uploadProgress !== undefined && (
                <div className="bubble-progress-bar">
                  <div className="bubble-progress-fill" style={{ width: `${msg.uploadProgress}%` }}></div>
                </div>
              )}

              {msg.text && <span className="msg-text">{msg.text}</span>}
              
              <div className="msg-meta">
                <span className="msg-time">{msg.timestamp.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</span>
                {msg.sender === 'me' && (
                  <span className="msg-status">
                    {msg.isPending ? ' 🕒' : ' ✓✓'}
                  </span>
                )}
              </div>
            </div>
          ))}

          {isTyping && <div className="typing-indicator">Support agent is typing...</div>}
          <div ref={messagesEndRef} />
        </div>

        <form className="chat-input-area" onSubmit={handleSendMessage}>
          <input type="file" ref={fileInputRef} hidden onChange={handleFileSelect} />
          <button type="button" className="attach-btn" onClick={() => fileInputRef.current?.click()} disabled={status !== 'JOINED'}>
            <svg viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" strokeWidth="2" fill="none"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path></svg>
          </button>
          <input type="text" placeholder="Type a message..." value={inputValue} onChange={e => setInputValue(e.target.value)} disabled={status !== 'JOINED'} />
          <button type="submit" className="send-btn" disabled={!inputValue.trim()}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"></path></svg>
          </button>
        </form>
      </div>
      <UserList users={onlineUsers} currentUserId={tempId} />
    </>
  );
};

export default App;