import express from 'express';
import db from '../utils/initDatabase.js';
import { verifyToken, optionalToken, requireTeacher } from '../middleware/auth.js';

const router = express.Router();

// GET /api/videos - Alle Videos (mit Filter)
router.get('/', optionalToken, (req, res) => {
  try {
    const { course_id, search, limit = 50, offset = 0 } = req.query;

    let query = `
      SELECT
        v.*,
        c.title as course_title,
        cat.name as category_name, cat.color as category_color
      FROM videos v
      JOIN courses c ON v.course_id = c.id
      LEFT JOIN categories cat ON c.category_id = cat.id
      WHERE v.is_published = 1 AND c.is_published = 1
    `;
    const params = [];

    if (course_id) {
      query += ' AND v.course_id = ?';
      params.push(course_id);
    }

    if (search) {
      query += ' AND (v.title LIKE ? OR v.description LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    query += ' ORDER BY v.course_id, v.order_index LIMIT ? OFFSET ?';
    params.push(Number(limit), Number(offset));

    const videos = db.prepare(query).all(...params);

    // Fortschritt hinzufügen wenn eingeloggt
    if (req.user) {
      const videoIds = videos.map(v => v.id);
      if (videoIds.length > 0) {
        const progress = db.prepare(`
          SELECT video_id, watched_seconds, is_completed
          FROM video_progress
          WHERE user_id = ? AND video_id IN (${videoIds.join(',')})
        `).all(req.user.id);

        const progressMap = new Map(progress.map(p => [p.video_id, p]));
        videos.forEach(video => {
          const p = progressMap.get(video.id);
          video.watched_seconds = p?.watched_seconds || 0;
          video.is_completed = p?.is_completed || false;
        });
      }
    }

    res.json(videos);
  } catch (error) {
    console.error('Get Videos Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen der Videos' });
  }
});

// GET /api/videos/:id - Einzelnes Video
router.get('/:id', optionalToken, (req, res) => {
  try {
    const video = db.prepare(`
      SELECT
        v.*,
        c.id as course_id, c.title as course_title, c.teacher_id,
        u.name as teacher_name, u.avatar as teacher_avatar,
        cat.name as category_name, cat.color as category_color
      FROM videos v
      JOIN courses c ON v.course_id = c.id
      LEFT JOIN users u ON c.teacher_id = u.id
      LEFT JOIN categories cat ON c.category_id = cat.id
      WHERE v.id = ?
    `).get(req.params.id);

    if (!video) {
      return res.status(404).json({ error: 'Video nicht gefunden' });
    }

    // Nächstes und vorheriges Video
    const nextVideo = db.prepare(`
      SELECT id, title FROM videos
      WHERE course_id = ? AND order_index > ? AND is_published = 1
      ORDER BY order_index ASC LIMIT 1
    `).get(video.course_id, video.order_index);

    const prevVideo = db.prepare(`
      SELECT id, title FROM videos
      WHERE course_id = ? AND order_index < ? AND is_published = 1
      ORDER BY order_index DESC LIMIT 1
    `).get(video.course_id, video.order_index);

    video.next_video = nextVideo;
    video.prev_video = prevVideo;

    // Fortschritt wenn eingeloggt
    if (req.user) {
      const progress = db.prepare(`
        SELECT watched_seconds, is_completed
        FROM video_progress
        WHERE user_id = ? AND video_id = ?
      `).get(req.user.id, video.id);

      video.watched_seconds = progress?.watched_seconds || 0;
      video.is_completed = progress?.is_completed || false;

      // Einschreibungsstatus prüfen
      const enrollment = db.prepare('SELECT id FROM enrollments WHERE user_id = ? AND course_id = ?').get(req.user.id, video.course_id);
      video.is_enrolled = !!enrollment;
    }

    // Quiz abrufen wenn vorhanden
    const quiz = db.prepare('SELECT id, title FROM quizzes WHERE video_id = ?').get(video.id);
    video.has_quiz = !!quiz;
    video.quiz_id = quiz?.id;

    res.json(video);
  } catch (error) {
    console.error('Get Video Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen des Videos' });
  }
});

// POST /api/videos - Video erstellen (Lehrer)
router.post('/', verifyToken, requireTeacher, (req, res) => {
  try {
    const { course_id, title, description, youtube_id, video_url, duration = 0 } = req.body;

    if (!course_id || !title) {
      return res.status(400).json({ error: 'Kurs und Titel sind erforderlich' });
    }

    // Kurs prüfen
    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(course_id);
    if (!course) {
      return res.status(404).json({ error: 'Kurs nicht gefunden' });
    }

    if (course.teacher_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Keine Berechtigung' });
    }

    // Nächsten order_index ermitteln
    const lastVideo = db.prepare('SELECT MAX(order_index) as max_order FROM videos WHERE course_id = ?').get(course_id);
    const order_index = (lastVideo?.max_order || 0) + 1;

    const result = db.prepare(`
      INSERT INTO videos (course_id, title, description, youtube_id, video_url, duration, order_index)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(course_id, title, description, youtube_id, video_url, duration, order_index);

    // Kursdauer aktualisieren
    db.prepare(`
      UPDATE courses SET duration = (SELECT SUM(duration) FROM videos WHERE course_id = ?)
      WHERE id = ?
    `).run(course_id, course_id);

    const video = db.prepare('SELECT * FROM videos WHERE id = ?').get(result.lastInsertRowid);

    res.status(201).json({
      message: 'Video erstellt',
      video
    });
  } catch (error) {
    console.error('Create Video Error:', error);
    res.status(500).json({ error: 'Video-Erstellung fehlgeschlagen' });
  }
});

// PUT /api/videos/:id - Video aktualisieren (Lehrer)
router.put('/:id', verifyToken, requireTeacher, (req, res) => {
  try {
    const video = db.prepare(`
      SELECT v.*, c.teacher_id
      FROM videos v
      JOIN courses c ON v.course_id = c.id
      WHERE v.id = ?
    `).get(req.params.id);

    if (!video) {
      return res.status(404).json({ error: 'Video nicht gefunden' });
    }

    if (video.teacher_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Keine Berechtigung' });
    }

    const { title, description, youtube_id, video_url, duration, order_index, is_published } = req.body;

    db.prepare(`
      UPDATE videos SET
        title = COALESCE(?, title),
        description = COALESCE(?, description),
        youtube_id = COALESCE(?, youtube_id),
        video_url = COALESCE(?, video_url),
        duration = COALESCE(?, duration),
        order_index = COALESCE(?, order_index),
        is_published = COALESCE(?, is_published)
      WHERE id = ?
    `).run(title, description, youtube_id, video_url, duration, order_index, is_published, req.params.id);

    // Kursdauer aktualisieren
    db.prepare(`
      UPDATE courses SET duration = (SELECT SUM(duration) FROM videos WHERE course_id = ?)
      WHERE id = ?
    `).run(video.course_id, video.course_id);

    const updatedVideo = db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id);

    res.json({
      message: 'Video aktualisiert',
      video: updatedVideo
    });
  } catch (error) {
    console.error('Update Video Error:', error);
    res.status(500).json({ error: 'Video-Aktualisierung fehlgeschlagen' });
  }
});

// DELETE /api/videos/:id - Video löschen (Lehrer)
router.delete('/:id', verifyToken, requireTeacher, (req, res) => {
  try {
    const video = db.prepare(`
      SELECT v.*, c.teacher_id
      FROM videos v
      JOIN courses c ON v.course_id = c.id
      WHERE v.id = ?
    `).get(req.params.id);

    if (!video) {
      return res.status(404).json({ error: 'Video nicht gefunden' });
    }

    if (video.teacher_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Keine Berechtigung' });
    }

    db.prepare('DELETE FROM videos WHERE id = ?').run(req.params.id);

    // Kursdauer aktualisieren
    db.prepare(`
      UPDATE courses SET duration = COALESCE((SELECT SUM(duration) FROM videos WHERE course_id = ?), 0)
      WHERE id = ?
    `).run(video.course_id, video.course_id);

    res.json({ message: 'Video gelöscht' });
  } catch (error) {
    console.error('Delete Video Error:', error);
    res.status(500).json({ error: 'Löschen fehlgeschlagen' });
  }
});

export default router;
