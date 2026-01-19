import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

let socket = null;

export const initSocket = (token) => {
  if (socket?.connected) {
    return socket;
  }

  socket = io(SOCKET_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
  });

  socket.on('connect', () => {
    console.log('🔌 Socket verbunden');
  });

  socket.on('connect_error', (error) => {
    console.error('Socket Verbindungsfehler:', error.message);
  });

  socket.on('disconnect', (reason) => {
    console.log('🔌 Socket getrennt:', reason);
  });

  return socket;
};

export const getSocket = () => socket;

export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};

// Chat Events
export const joinRoom = (roomId) => {
  socket?.emit('chat:join', roomId);
};

export const leaveRoom = (roomId) => {
  socket?.emit('chat:leave', roomId);
};

export const sendMessage = (roomId, content, type = 'text', fileUrl = null, fileName = null) => {
  socket?.emit('chat:message', {
    roomId,
    content,
    type,
    fileUrl,
    fileName,
  });
};

export const sendTyping = (roomId, isTyping) => {
  socket?.emit('chat:typing', { roomId, isTyping });
};

export const markAsRead = (roomId) => {
  socket?.emit('chat:read', roomId);
};

// Video Progress
export const syncVideoProgress = (videoId, watchedSeconds, totalSeconds) => {
  socket?.emit('video:progress', { videoId, watchedSeconds, totalSeconds });
};

// Event Listener Helfer
export const onMessage = (callback) => {
  socket?.on('chat:message', callback);
  return () => socket?.off('chat:message', callback);
};

export const onTyping = (callback) => {
  socket?.on('chat:typing', callback);
  return () => socket?.off('chat:typing', callback);
};

export const onUserOnline = (callback) => {
  socket?.on('user:online', callback);
  return () => socket?.off('user:online', callback);
};

export const onUserOffline = (callback) => {
  socket?.on('user:offline', callback);
  return () => socket?.off('user:offline', callback);
};

export const onUsersOnline = (callback) => {
  socket?.on('users:online', callback);
  return () => socket?.off('users:online', callback);
};

export default {
  initSocket,
  getSocket,
  disconnectSocket,
  joinRoom,
  leaveRoom,
  sendMessage,
  sendTyping,
  markAsRead,
  syncVideoProgress,
  onMessage,
  onTyping,
  onUserOnline,
  onUserOffline,
  onUsersOnline,
};
