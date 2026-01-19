import express from 'express';
import bcrypt from 'bcryptjs';
import db from '../utils/initDatabase.js';
import { generateToken, verifyToken } from '../middleware/auth.js';

const router = express.Router();

// POST /api/auth/register - Registrierung
router.post('/register', async (req, res) => {
  try {
    const { email, password, name, role = 'student' } = req.body;

    // Validierung
    if (!email || !password || !name) {
      return res.status(400).json({ error: 'Alle Felder sind erforderlich' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Passwort muss mindestens 6 Zeichen haben' });
    }

    // E-Mail Format prüfen
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
    }

    // Prüfen ob E-Mail bereits existiert
    const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existingUser) {
      return res.status(400).json({ error: 'E-Mail ist bereits registriert' });
    }

    // Passwort hashen
    const hashedPassword = await bcrypt.hash(password, 10);

    // Benutzer erstellen
    const result = db.prepare(`
      INSERT INTO users (email, password, name, role)
      VALUES (?, ?, ?, ?)
    `).run(email, hashedPassword, name, role === 'teacher' ? 'student' : role);

    // Benutzer abrufen
    const user = db.prepare('SELECT id, email, name, role, avatar, bio, created_at FROM users WHERE id = ?').get(result.lastInsertRowid);

    // Zum allgemeinen Chat hinzufügen
    const generalChat = db.prepare('SELECT id FROM chat_rooms WHERE name = ?').get('Allgemeiner Chat');
    if (generalChat) {
      db.prepare('INSERT OR IGNORE INTO chat_room_members (room_id, user_id) VALUES (?, ?)').run(generalChat.id, user.id);
    }

    // Token generieren
    const token = generateToken(user);

    res.status(201).json({
      message: 'Registrierung erfolgreich',
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        avatar: user.avatar,
        bio: user.bio
      },
      token
    });
  } catch (error) {
    console.error('Register Error:', error);
    res.status(500).json({ error: 'Registrierung fehlgeschlagen' });
  }
});

// POST /api/auth/login - Login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validierung
    if (!email || !password) {
      return res.status(400).json({ error: 'E-Mail und Passwort sind erforderlich' });
    }

    // Benutzer finden
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

    if (!user) {
      return res.status(401).json({ error: 'Ungültige Anmeldedaten' });
    }

    // Passwort prüfen
    const isValidPassword = await bcrypt.compare(password, user.password);

    if (!isValidPassword) {
      return res.status(401).json({ error: 'Ungültige Anmeldedaten' });
    }

    // Last Login aktualisieren
    db.prepare('UPDATE users SET last_login = CURRENT_TIMESTAMP, is_online = 1 WHERE id = ?').run(user.id);

    // Token generieren
    const token = generateToken(user);

    res.json({
      message: 'Login erfolgreich',
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        avatar: user.avatar,
        bio: user.bio
      },
      token
    });
  } catch (error) {
    console.error('Login Error:', error);
    res.status(500).json({ error: 'Login fehlgeschlagen' });
  }
});

// POST /api/auth/logout - Logout
router.post('/logout', verifyToken, (req, res) => {
  try {
    db.prepare('UPDATE users SET is_online = 0 WHERE id = ?').run(req.user.id);
    res.json({ message: 'Logout erfolgreich' });
  } catch (error) {
    console.error('Logout Error:', error);
    res.status(500).json({ error: 'Logout fehlgeschlagen' });
  }
});

// GET /api/auth/me - Aktueller Benutzer
router.get('/me', verifyToken, (req, res) => {
  try {
    const user = db.prepare(`
      SELECT id, email, name, role, avatar, bio, phone, created_at, last_login
      FROM users WHERE id = ?
    `).get(req.user.id);

    if (!user) {
      return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    }

    // Statistiken abrufen
    const stats = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM enrollments WHERE user_id = ?) as enrolled_courses,
        (SELECT COUNT(*) FROM video_progress WHERE user_id = ? AND is_completed = 1) as completed_videos,
        (SELECT COUNT(*) FROM quiz_results WHERE user_id = ?) as completed_quizzes
    `).get(user.id, user.id, user.id);

    res.json({
      ...user,
      stats
    });
  } catch (error) {
    console.error('Get Me Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen der Benutzerdaten' });
  }
});

// PUT /api/auth/password - Passwort ändern
router.put('/password', verifyToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Alle Felder sind erforderlich' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'Neues Passwort muss mindestens 6 Zeichen haben' });
    }

    // Aktuelles Passwort prüfen
    const user = db.prepare('SELECT password FROM users WHERE id = ?').get(req.user.id);
    const isValid = await bcrypt.compare(currentPassword, user.password);

    if (!isValid) {
      return res.status(401).json({ error: 'Aktuelles Passwort ist falsch' });
    }

    // Neues Passwort setzen
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    db.prepare('UPDATE users SET password = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(hashedPassword, req.user.id);

    res.json({ message: 'Passwort erfolgreich geändert' });
  } catch (error) {
    console.error('Password Change Error:', error);
    res.status(500).json({ error: 'Passwortänderung fehlgeschlagen' });
  }
});

// POST /api/auth/verify - Token verifizieren
router.post('/verify', verifyToken, (req, res) => {
  res.json({
    valid: true,
    user: req.user
  });
});

export default router;
