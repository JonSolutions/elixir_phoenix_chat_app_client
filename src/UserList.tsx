import React from 'react';
import './UserList.module.css';


type OnlineUser = {
  user_id: string;
  onlineAt: string; // or 'number' if you are sending a raw integer from Elixir
  count: number;
}

interface UserListProps {
  users: OnlineUser[];
  currentUserId: string; // To highlight "You"
}

const UserList: React.FC<UserListProps> = ({ users, currentUserId }) => {
  return (
    <div className="user-sidebar">
      <div className="sidebar-header">
        <h3 style={{color: 'black'}}>Online Users</h3>
        <span className="user-count" style={{color: 'black'}}>{users.length}</span>
      </div>
      
      <div className="user-scroll-area" style={{color: 'black'}}>
        {users.length === 0 ? (
          <div className="empty-state">No one else is here.</div>
        ) : (
          users.map((user) => (
            <div key={user.user_id} className={`user-item ${user.user_id === currentUserId ? 'is-me' : ''}`}>
              {/* Avatar Circle with Initial */}
              <div className="avatar" style={{color: 'black'}}>
                {user.user_id.charAt(0).toUpperCase()}
                <span className="status-dot online"></span>
              </div>
              
              <div className="user-info">
                <span className="user-name" style={{color: 'black'}}>
                  {user.user_id === currentUserId ? `${user.user_id} (You)` : user.user_id}
                </span>
                <span className="device-count" style={{color: 'black'}}>
                  {user.count === 1 ? '  ->  Mobile' : `  ->  ${user.count} devices`}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default UserList;