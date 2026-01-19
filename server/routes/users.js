import express from 'express';
import db from '../utils/initDatabase.js';
import { verifyToken, requireAdmin } from '../middleware/auth.js';

const router = express.Router();

// GET /api/users - Alle Benutzer (Admin)
router.get('/', verifyToken, requireAdmin, (req, res) => {
  try {
    const { role, search, limit = 50, offset = 0 } = req.query;

    let query = 'SELECT id, email, name, role, avatar, bio, created_at, last_login, is_online FROM users WHERE 1=1';
    const params = [];

    if (role) {
      query += ' AND role = ?';
      params.push(role);
    }

    if (search) {
      query += ' AND (name LIKE ? OR email LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(Number(limit), Number(offset));

    const users = db.prepare(query).all(...params);
    const total = db.prepare('SELECT COUNT(*) as count FROM users').get().count;

    res.json({ users, total });
  } catch (error) {
    console.error('Get Users Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen der Benutzer' });
  }
});

// GET /api/users/online - Online Benutzer
router.get('/online', verifyToken, (req, res) => {
  try {
    const users = db.prepare(`
      SELECT id, name, role, avatar, is_online
      FROM users
      WHERE is_online = 1
      ORDER BY name ASC
    `).all();

    res.json(users);
  } catch (error) {
    console.error('Get Online Users Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen der Online-Benutzer' });
  }
});

// GET /api/users/teachers - Alle Lehrer
router.get('/teachers', verifyToken, (req, res) => {
  try {
    const teachers = db.prepare(`
      SELECT id, name, avatar, bio,
        (SELECT COUNT(*) FROM courses WHERE teacher_id = users.id) as course_count
      FROM users
      WHERE role = 'teacher'
      ORDER BY name ASC
    `).all();

    res.json(teachers);
  } catch (error) {
    console.error('Get Teachers Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen der Lehrer' });
  }
});

// GET /api/users/:id - Einzelner Benutzer
router.get('/:id', verifyToken, (req, res) => {
  try {
    const user = db.prepare(`
      SELECT id, name, role, avatar, bio, created_at
      FROM users WHERE id = ?
    `).get(req.params.id);

    if (!user) {
      return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    }

    // Zusätzliche Infos für Lehrer
    if (user.role === 'teacher') {
      const courses = db.prepare(`
        SELECT id, title, thumbnail,
          (SELECT COUNT(*) FROM enrollments WHERE course_id = courses.id) as student_count
        FROM courses WHERE teacher_id = ?
      `).all(user.id);
      user.courses = courses;
    }

    res.json(user);
  } catch (error) {
    console.error('Get User Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen des Benutzers' });
  }
});

// PUT /api/users/profile - Profil aktualisieren
router.put('/profile', verifyToken, (req, res) => {
  try {
    const { name, bio, phone, avatar } = req.body;

    const updates = [];
    const params = [];

    if (name) {
      updates.push('name = ?');
      params.push(name);
    }
    if (bio !== undefined) {
      updates.push('bio = ?');
      params.push(bio);
    }
    if (phone !== undefined) {
      updates.push('phone = ?');
      params.push(phone);
    }
    if (avatar !== undefined) {
      updates.push('avatar = ?');
      params.push(avatar);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'Keine Änderungen angegeben' });
    }

    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(req.user.id);

    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);

    const updatedUser = db.prepare('SELECT id, email, name, role, avatar, bio, phone FROM users WHERE id = ?').get(req.user.id);

    res.json({
      message: 'Profil aktualisiert',
      user: updatedUser
    });
  } catch (error) {
    console.error('Update Profile Error:', error);
    res.status(500).json({ error: 'Profil-Aktualisierung fehlgeschlagen' });
  }
});

// PUT /api/users/:id/role - Rolle ändern (Admin)
router.put('/:id/role', verifyToken, requireAdmin, (req, res) => {
  try {
    const { role } = req.body;

    if (!['student', 'teacher', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Ungültige Rolle' });
    }

    // Verhindere Selbst-Downgrade
    if (Number(req.params.id) === req.user.id && role !== 'admin') {
      return res.status(400).json({ error: 'Sie können sich nicht selbst herabstufen' });
    }

    db.prepare('UPDATE users SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(role, req.params.id);

    res.json({ message: 'Rolle aktualisiert' });
  } catch (error) {
    console.error('Update Role Error:', error);
    res.status(500).json({ error: 'Rollenänderung fehlgeschlagen' });
  }
});

// DELETE /api/users/:id - Benutzer löschen (Admin)
router.delete('/:id', verifyToken, requireAdmin, (req, res) => {
  try {
    if (Number(req.params.id) === req.user.id) {
      return res.status(400).json({ error: 'Sie können sich nicht selbst löschen' });
    }

    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(req.params.id);

    if (!user) {
      return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    }

    db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);

    res.json({ message: 'Benutzer gelöscht' });
  } catch (error) {
    console.error('Delete User Error:', error);
    res.status(500).json({ error: 'Löschen fehlgeschlagen' });
  }
});

export default router;
