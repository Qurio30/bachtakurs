import express from 'express';
import db from '../utils/initDatabase.js';
import { verifyToken } from '../middleware/auth.js';

const router = express.Router();

// GET /api/chat/rooms - Chat-Räume des Benutzers
router.get('/rooms', verifyToken, (req, res) => {
  try {
    const rooms = db.prepare(`
      SELECT
        r.id, r.name, r.type, r.course_id,
        (SELECT content FROM messages WHERE room_id = r.id ORDER BY created_at DESC LIMIT 1) as last_message,
        (SELECT created_at FROM messages WHERE room_id = r.id ORDER BY created_at DESC LIMIT 1) as last_message_time,
        (SELECT COUNT(*) FROM messages WHERE room_id = r.id AND is_read = 0 AND user_id != ?) as unread_count
      FROM chat_rooms r
      JOIN chat_room_members m ON r.id = m.room_id
      WHERE m.user_id = ?
      ORDER BY last_message_time DESC NULLS LAST
    `).all(req.user.id, req.user.id);

    // Für private Chats den anderen Benutzer abrufen
    rooms.forEach(room => {
      if (room.type === 'private') {
        const otherUser = db.prepare(`
          SELECT u.id, u.name, u.avatar, u.is_online
          FROM chat_room_members m
          JOIN users u ON m.user_id = u.id
          WHERE m.room_id = ? AND m.user_id != ?
        `).get(room.id, req.user.id);
        room.other_user = otherUser;
      } else {
        // Mitglieder-Anzahl für Gruppen
        room.member_count = db.prepare('SELECT COUNT(*) as count FROM chat_room_members WHERE room_id = ?').get(room.id).count;
      }
    });

    res.json(rooms);
  } catch (error) {
    console.error('Get Rooms Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen der Chat-Räume' });
  }
});

// GET /api/chat/rooms/:id - Einzelner Chat-Raum
router.get('/rooms/:id', verifyToken, (req, res) => {
  try {
    // Prüfen ob Mitglied
    const membership = db.prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(req.params.id, req.user.id);

    if (!membership) {
      return res.status(403).json({ error: 'Kein Zugang zu diesem Chat' });
    }

    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);

    if (!room) {
      return res.status(404).json({ error: 'Chat-Raum nicht gefunden' });
    }

    // Mitglieder abrufen
    const members = db.prepare(`
      SELECT u.id, u.name, u.avatar, u.role, u.is_online
      FROM chat_room_members m
      JOIN users u ON m.user_id = u.id
      WHERE m.room_id = ?
      ORDER BY u.name
    `).all(room.id);

    room.members = members;

    res.json(room);
  } catch (error) {
    console.error('Get Room Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen des Chat-Raums' });
  }
});

// GET /api/chat/rooms/:id/messages - Nachrichten eines Raums
router.get('/rooms/:id/messages', verifyToken, (req, res) => {
  try {
    const { limit = 50, before } = req.query;

    // Prüfen ob Mitglied
    const membership = db.prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(req.params.id, req.user.id);

    if (!membership) {
      return res.status(403).json({ error: 'Kein Zugang zu diesem Chat' });
    }

    let query = `
      SELECT
        m.id, m.content, m.type, m.file_url, m.file_name, m.created_at, m.is_read,
        u.id as user_id, u.name as user_name, u.avatar as user_avatar, u.role as user_role
      FROM messages m
      JOIN users u ON m.user_id = u.id
      WHERE m.room_id = ?
    `;
    const params = [req.params.id];

    if (before) {
      query += ' AND m.id < ?';
      params.push(before);
    }

    query += ' ORDER BY m.created_at DESC LIMIT ?';
    params.push(Number(limit));

    const messages = db.prepare(query).all(...params);

    // Nachrichten als gelesen markieren
    db.prepare('UPDATE messages SET is_read = 1 WHERE room_id = ? AND user_id != ?').run(req.params.id, req.user.id);

    // Chronologische Reihenfolge
    res.json(messages.reverse());
  } catch (error) {
    console.error('Get Messages Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen der Nachrichten' });
  }
});

// POST /api/chat/rooms/:id/messages - Nachricht senden
router.post('/rooms/:id/messages', verifyToken, (req, res) => {
  try {
    const { content, type = 'text', file_url, file_name } = req.body;

    if (!content && type === 'text') {
      return res.status(400).json({ error: 'Nachricht ist erforderlich' });
    }

    // Prüfen ob Mitglied
    const membership = db.prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(req.params.id, req.user.id);

    if (!membership) {
      return res.status(403).json({ error: 'Kein Zugang zu diesem Chat' });
    }

    const result = db.prepare(`
      INSERT INTO messages (room_id, user_id, content, type, file_url, file_name)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(req.params.id, req.user.id, content, type, file_url, file_name);

    const message = db.prepare(`
      SELECT
        m.id, m.content, m.type, m.file_url, m.file_name, m.created_at, m.is_read,
        u.id as user_id, u.name as user_name, u.avatar as user_avatar, u.role as user_role
      FROM messages m
      JOIN users u ON m.user_id = u.id
      WHERE m.id = ?
    `).get(result.lastInsertRowid);

    res.status(201).json(message);
  } catch (error) {
    console.error('Send Message Error:', error);
    res.status(500).json({ error: 'Nachricht konnte nicht gesendet werden' });
  }
});

// POST /api/chat/rooms - Neuen Chat-Raum erstellen
router.post('/rooms', verifyToken, (req, res) => {
  try {
    const { name, type = 'group', user_ids = [], course_id } = req.body;

    // Für private Chats prüfen ob bereits existiert
    if (type === 'private' && user_ids.length === 1) {
      const existingRoom = db.prepare(`
        SELECT r.id FROM chat_rooms r
        JOIN chat_room_members m1 ON r.id = m1.room_id AND m1.user_id = ?
        JOIN chat_room_members m2 ON r.id = m2.room_id AND m2.user_id = ?
        WHERE r.type = 'private'
      `).get(req.user.id, user_ids[0]);

      if (existingRoom) {
        const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(existingRoom.id);
        return res.json(room);
      }
    }

    // Raum erstellen
    const result = db.prepare(`
      INSERT INTO chat_rooms (name, type, course_id)
      VALUES (?, ?, ?)
    `).run(name || 'Neuer Chat', type, course_id);

    const roomId = result.lastInsertRowid;

    // Ersteller hinzufügen
    db.prepare('INSERT INTO chat_room_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);

    // Weitere Mitglieder hinzufügen
    const addMember = db.prepare('INSERT OR IGNORE INTO chat_room_members (room_id, user_id) VALUES (?, ?)');
    user_ids.forEach(userId => {
      if (userId !== req.user.id) {
        addMember.run(roomId, userId);
      }
    });

    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);

    res.status(201).json(room);
  } catch (error) {
    console.error('Create Room Error:', error);
    res.status(500).json({ error: 'Chat-Raum konnte nicht erstellt werden' });
  }
});

// POST /api/chat/rooms/:id/members - Mitglied hinzufügen
router.post('/rooms/:id/members', verifyToken, (req, res) => {
  try {
    const { user_id } = req.body;

    // Prüfen ob Mitglied
    const membership = db.prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(req.params.id, req.user.id);

    if (!membership) {
      return res.status(403).json({ error: 'Kein Zugang zu diesem Chat' });
    }

    // Prüfen ob bereits Mitglied
    const existing = db.prepare('SELECT * FROM chat_room_members WHERE room_id = ? AND user_id = ?').get(req.params.id, user_id);

    if (existing) {
      return res.status(400).json({ error: 'Benutzer ist bereits Mitglied' });
    }

    db.prepare('INSERT INTO chat_room_members (room_id, user_id) VALUES (?, ?)').run(req.params.id, user_id);

    // System-Nachricht
    const user = db.prepare('SELECT name FROM users WHERE id = ?').get(user_id);
    db.prepare(`
      INSERT INTO messages (room_id, user_id, content, type)
      VALUES (?, ?, ?, 'system')
    `).run(req.params.id, req.user.id, `${user.name} wurde hinzugefügt`);

    res.json({ message: 'Mitglied hinzugefügt' });
  } catch (error) {
    console.error('Add Member Error:', error);
    res.status(500).json({ error: 'Mitglied konnte nicht hinzugefügt werden' });
  }
});

// DELETE /api/chat/rooms/:id/leave - Chat verlassen
router.delete('/rooms/:id/leave', verifyToken, (req, res) => {
  try {
    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(req.params.id);

    if (!room) {
      return res.status(404).json({ error: 'Chat-Raum nicht gefunden' });
    }

    if (room.type === 'private') {
      return res.status(400).json({ error: 'Private Chats können nicht verlassen werden' });
    }

    db.prepare('DELETE FROM chat_room_members WHERE room_id = ? AND user_id = ?').run(req.params.id, req.user.id);

    // System-Nachricht
    db.prepare(`
      INSERT INTO messages (room_id, user_id, content, type)
      VALUES (?, ?, ?, 'system')
    `).run(req.params.id, req.user.id, `${req.user.name} hat den Chat verlassen`);

    res.json({ message: 'Chat verlassen' });
  } catch (error) {
    console.error('Leave Room Error:', error);
    res.status(500).json({ error: 'Fehler beim Verlassen des Chats' });
  }
});

// GET /api/chat/direct/:userId - Direkten Chat mit Benutzer starten
router.get('/direct/:userId', verifyToken, (req, res) => {
  try {
    const targetUserId = Number(req.params.userId);

    if (targetUserId === req.user.id) {
      return res.status(400).json({ error: 'Kann keinen Chat mit sich selbst starten' });
    }

    // Prüfen ob Benutzer existiert
    const targetUser = db.prepare('SELECT id, name FROM users WHERE id = ?').get(targetUserId);
    if (!targetUser) {
      return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    }

    // Existierenden privaten Chat suchen
    const existingRoom = db.prepare(`
      SELECT r.* FROM chat_rooms r
      JOIN chat_room_members m1 ON r.id = m1.room_id AND m1.user_id = ?
      JOIN chat_room_members m2 ON r.id = m2.room_id AND m2.user_id = ?
      WHERE r.type = 'private'
    `).get(req.user.id, targetUserId);

    if (existingRoom) {
      return res.json(existingRoom);
    }

    // Neuen privaten Chat erstellen
    const result = db.prepare(`
      INSERT INTO chat_rooms (name, type)
      VALUES (?, 'private')
    `).run(`Chat: ${req.user.name} & ${targetUser.name}`);

    const roomId = result.lastInsertRowid;

    db.prepare('INSERT INTO chat_room_members (room_id, user_id) VALUES (?, ?)').run(roomId, req.user.id);
    db.prepare('INSERT INTO chat_room_members (room_id, user_id) VALUES (?, ?)').run(roomId, targetUserId);

    const room = db.prepare('SELECT * FROM chat_rooms WHERE id = ?').get(roomId);

    res.status(201).json(room);
  } catch (error) {
    console.error('Direct Chat Error:', error);
    res.status(500).json({ error: 'Chat konnte nicht erstellt werden' });
  }
});

export default router;
