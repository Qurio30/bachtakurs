import jwt from 'jsonwebtoken';
import db from './initDatabase.js';

const JWT_SECRET = process.env.JWT_SECRET || 'kursapp-super-secret-key-2024';

// Online Benutzer tracken
const onlineUsers = new Map();

export const setupSocketHandlers = (io) => {
  // Middleware für Socket-Authentifizierung
  io.use((socket, next) => {
    const token = socket.handshake.auth.token;

    if (!token) {
      return next(new Error('Authentifizierung erforderlich'));
    }

    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      const user = db.prepare('SELECT id, name, role, avatar FROM users WHERE id = ?').get(decoded.id);

      if (!user) {
        return next(new Error('Benutzer nicht gefunden'));
      }

      socket.user = user;
      next();
    } catch (error) {
      return next(new Error('Ungültiger Token'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.user;
    console.log(`🔌 ${user.name} verbunden (Socket: ${socket.id})`);

    // Benutzer als online markieren
    onlineUsers.set(user.id, {
      ...user,
      socketId: socket.id,
      connectedAt: new Date()
    });

    db.prepare('UPDATE users SET is_online = 1 WHERE id = ?').run(user.id);

    // Alle Chat-Räume des Benutzers joinen
    const userRooms = db.prepare(`
      SELECT room_id FROM chat_room_members WHERE user_id = ?
    `).all(user.id);

    userRooms.forEach(room => {
      socket.join(`room:${room.room_id}`);
    });

    // Online-Status an alle senden
    io.emit('user:online', {
      userId: user.id,
      name: user.name,
      avatar: user.avatar
    });

    // Online Benutzer Liste senden
    socket.emit('users:online', Array.from(onlineUsers.values()).map(u => ({
      id: u.id,
      name: u.name,
      avatar: u.avatar,
      role: u.role
    })));

    // Chat-Nachricht senden
    socket.on('chat:message', (data) => {
      try {
        const { roomId, content, type = 'text', fileUrl, fileName } = data;

        // Prüfen ob Mitglied
        const membership = db.prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(roomId, user.id);

        if (!membership) {
          return socket.emit('error', { message: 'Kein Zugang zu diesem Chat' });
        }

        // Nachricht speichern
        const result = db.prepare(`
          INSERT INTO messages (room_id, user_id, content, type, file_url, file_name)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(roomId, user.id, content, type, fileUrl, fileName);

        const message = {
          id: result.lastInsertRowid,
          room_id: roomId,
          content,
          type,
          file_url: fileUrl,
          file_name: fileName,
          created_at: new Date().toISOString(),
          user_id: user.id,
          user_name: user.name,
          user_avatar: user.avatar,
          user_role: user.role
        };

        // An alle im Raum senden (inklusive Sender)
        io.to(`room:${roomId}`).emit('chat:message', message);

      } catch (error) {
        console.error('Socket Message Error:', error);
        socket.emit('error', { message: 'Nachricht konnte nicht gesendet werden' });
      }
    });

    // Chat-Raum beitreten
    socket.on('chat:join', (roomId) => {
      const membership = db.prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(roomId, user.id);

      if (membership) {
        socket.join(`room:${roomId}`);
        socket.emit('chat:joined', { roomId });
      }
    });

    // Chat-Raum verlassen
    socket.on('chat:leave', (roomId) => {
      socket.leave(`room:${roomId}`);
    });

    // Typing Indicator
    socket.on('chat:typing', (data) => {
      const { roomId, isTyping } = data;
      socket.to(`room:${roomId}`).emit('chat:typing', {
        roomId,
        userId: user.id,
        userName: user.name,
        isTyping
      });
    });

    // Video-Fortschritt synchronisieren
    socket.on('video:progress', (data) => {
      const { videoId, watchedSeconds, totalSeconds } = data;

      // Fortschritt speichern
      const is_completed = totalSeconds > 0 && watchedSeconds >= totalSeconds * 0.9;

      db.prepare(`
        INSERT INTO video_progress (user_id, video_id, watched_seconds, total_seconds, is_completed, last_watched)
        VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id, video_id) DO UPDATE SET
          watched_seconds = MAX(watched_seconds, excluded.watched_seconds),
          total_seconds = excluded.total_seconds,
          is_completed = CASE WHEN excluded.is_completed = 1 THEN 1 ELSE is_completed END,
          last_watched = CURRENT_TIMESTAMP
      `).run(user.id, videoId, watchedSeconds, totalSeconds, is_completed ? 1 : 0);
    });

    // Nachricht als gelesen markieren
    socket.on('chat:read', (roomId) => {
      db.prepare('UPDATE messages SET is_read = 1 WHERE room_id = ? AND user_id != ?').run(roomId, user.id);
    });

    // Verbindung getrennt
    socket.on('disconnect', () => {
      console.log(`🔌 ${user.name} getrennt`);

      onlineUsers.delete(user.id);
      db.prepare('UPDATE users SET is_online = 0 WHERE id = ?').run(user.id);

      // Offline-Status an alle senden
      io.emit('user:offline', {
        userId: user.id
      });
    });

    // Fehlerbehandlung
    socket.on('error', (error) => {
      console.error('Socket Error:', error);
    });
  });

  return io;
};

// Hilfsfunktion: Nachricht an bestimmten Benutzer senden
export const sendToUser = (io, userId, event, data) => {
  const userSocket = onlineUsers.get(userId);
  if (userSocket) {
    io.to(userSocket.socketId).emit(event, data);
  }
};

// Hilfsfunktion: Online-Status prüfen
export const isUserOnline = (userId) => {
  return onlineUsers.has(userId);
};

// Hilfsfunktion: Alle Online-Benutzer
export const getOnlineUsers = () => {
  return Array.from(onlineUsers.values());
};
