import express from 'express';
import db from '../utils/initDatabase.js';
import { verifyToken, optionalToken, requireTeacher } from '../middleware/auth.js';

const router = express.Router();

// GET /api/courses - Alle Kurse
router.get('/', optionalToken, (req, res) => {
  try {
    const { category, search, level, limit = 50, offset = 0 } = req.query;

    let query = `
      SELECT
        c.id, c.title, c.description, c.thumbnail, c.level, c.duration, c.created_at,
        cat.id as category_id, cat.name as category_name, cat.icon as category_icon, cat.color as category_color,
        u.id as teacher_id, u.name as teacher_name, u.avatar as teacher_avatar,
        (SELECT COUNT(*) FROM videos WHERE course_id = c.id) as video_count,
        (SELECT COUNT(*) FROM enrollments WHERE course_id = c.id) as student_count
      FROM courses c
      LEFT JOIN categories cat ON c.category_id = cat.id
      LEFT JOIN users u ON c.teacher_id = u.id
      WHERE c.is_published = 1
    `;
    const params = [];

    if (category) {
      query += ' AND c.category_id = ?';
      params.push(category);
    }

    if (search) {
      query += ' AND (c.title LIKE ? OR c.description LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    if (level) {
      query += ' AND c.level = ?';
      params.push(level);
    }

    query += ' ORDER BY c.created_at DESC LIMIT ? OFFSET ?';
    params.push(Number(limit), Number(offset));

    const courses = db.prepare(query).all(...params);

    // Einschreibungsstatus hinzufügen wenn eingeloggt
    if (req.user) {
      const enrollments = db.prepare('SELECT course_id FROM enrollments WHERE user_id = ?').all(req.user.id);
      const enrolledIds = new Set(enrollments.map(e => e.course_id));
      courses.forEach(course => {
        course.is_enrolled = enrolledIds.has(course.id);
      });
    }

    const total = db.prepare('SELECT COUNT(*) as count FROM courses WHERE is_published = 1').get().count;

    res.json({ courses, total });
  } catch (error) {
    console.error('Get Courses Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen der Kurse' });
  }
});

// GET /api/courses/categories - Alle Kategorien
router.get('/categories', (req, res) => {
  try {
    const categories = db.prepare(`
      SELECT c.*,
        (SELECT COUNT(*) FROM courses WHERE category_id = c.id AND is_published = 1) as course_count
      FROM categories c
      ORDER BY c.name ASC
    `).all();

    res.json(categories);
  } catch (error) {
    console.error('Get Categories Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen der Kategorien' });
  }
});

// GET /api/courses/my - Meine eingeschriebenen Kurse
router.get('/my', verifyToken, (req, res) => {
  try {
    const courses = db.prepare(`
      SELECT
        c.id, c.title, c.description, c.thumbnail, c.level,
        cat.name as category_name, cat.icon as category_icon, cat.color as category_color,
        u.name as teacher_name,
        e.enrolled_at,
        (SELECT COUNT(*) FROM videos WHERE course_id = c.id) as total_videos,
        (SELECT COUNT(*) FROM video_progress vp
          JOIN videos v ON vp.video_id = v.id
          WHERE v.course_id = c.id AND vp.user_id = ? AND vp.is_completed = 1) as completed_videos
      FROM enrollments e
      JOIN courses c ON e.course_id = c.id
      LEFT JOIN categories cat ON c.category_id = cat.id
      LEFT JOIN users u ON c.teacher_id = u.id
      WHERE e.user_id = ?
      ORDER BY e.enrolled_at DESC
    `).all(req.user.id, req.user.id);

    courses.forEach(course => {
      course.progress = course.total_videos > 0
        ? Math.round((course.completed_videos / course.total_videos) * 100)
        : 0;
    });

    res.json(courses);
  } catch (error) {
    console.error('Get My Courses Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen Ihrer Kurse' });
  }
});

// GET /api/courses/:id - Einzelner Kurs
router.get('/:id', optionalToken, (req, res) => {
  try {
    const course = db.prepare(`
      SELECT
        c.*,
        cat.name as category_name, cat.icon as category_icon, cat.color as category_color,
        u.id as teacher_id, u.name as teacher_name, u.avatar as teacher_avatar, u.bio as teacher_bio,
        (SELECT COUNT(*) FROM enrollments WHERE course_id = c.id) as student_count
      FROM courses c
      LEFT JOIN categories cat ON c.category_id = cat.id
      LEFT JOIN users u ON c.teacher_id = u.id
      WHERE c.id = ?
    `).get(req.params.id);

    if (!course) {
      return res.status(404).json({ error: 'Kurs nicht gefunden' });
    }

    // Videos abrufen
    const videos = db.prepare(`
      SELECT id, title, description, youtube_id, duration, order_index
      FROM videos
      WHERE course_id = ? AND is_published = 1
      ORDER BY order_index ASC
    `).all(course.id);

    // Fortschritt hinzufügen wenn eingeloggt
    if (req.user) {
      const enrollment = db.prepare('SELECT * FROM enrollments WHERE user_id = ? AND course_id = ?').get(req.user.id, course.id);
      course.is_enrolled = !!enrollment;

      const progress = db.prepare(`
        SELECT video_id, watched_seconds, is_completed
        FROM video_progress
        WHERE user_id = ? AND video_id IN (SELECT id FROM videos WHERE course_id = ?)
      `).all(req.user.id, course.id);

      const progressMap = new Map(progress.map(p => [p.video_id, p]));
      videos.forEach(video => {
        const p = progressMap.get(video.id);
        video.watched_seconds = p?.watched_seconds || 0;
        video.is_completed = p?.is_completed || false;
      });
    }

    course.videos = videos;

    res.json(course);
  } catch (error) {
    console.error('Get Course Error:', error);
    res.status(500).json({ error: 'Fehler beim Abrufen des Kurses' });
  }
});

// POST /api/courses - Kurs erstellen (Lehrer)
router.post('/', verifyToken, requireTeacher, (req, res) => {
  try {
    const { title, description, category_id, thumbnail, level = 'beginner' } = req.body;

    if (!title) {
      return res.status(400).json({ error: 'Titel ist erforderlich' });
    }

    const result = db.prepare(`
      INSERT INTO courses (title, description, category_id, teacher_id, thumbnail, level)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(title, description, category_id, req.user.id, thumbnail, level);

    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(result.lastInsertRowid);

    res.status(201).json({
      message: 'Kurs erstellt',
      course
    });
  } catch (error) {
    console.error('Create Course Error:', error);
    res.status(500).json({ error: 'Kurserstellung fehlgeschlagen' });
  }
});

// PUT /api/courses/:id - Kurs aktualisieren (Lehrer)
router.put('/:id', verifyToken, requireTeacher, (req, res) => {
  try {
    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id);

    if (!course) {
      return res.status(404).json({ error: 'Kurs nicht gefunden' });
    }

    if (course.teacher_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Keine Berechtigung' });
    }

    const { title, description, category_id, thumbnail, level, is_published } = req.body;

    db.prepare(`
      UPDATE courses SET
        title = COALESCE(?, title),
        description = COALESCE(?, description),
        category_id = COALESCE(?, category_id),
        thumbnail = COALESCE(?, thumbnail),
        level = COALESCE(?, level),
        is_published = COALESCE(?, is_published),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(title, description, category_id, thumbnail, level, is_published, req.params.id);

    const updatedCourse = db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id);

    res.json({
      message: 'Kurs aktualisiert',
      course: updatedCourse
    });
  } catch (error) {
    console.error('Update Course Error:', error);
    res.status(500).json({ error: 'Kurs-Aktualisierung fehlgeschlagen' });
  }
});

// POST /api/courses/:id/enroll - In Kurs einschreiben
router.post('/:id/enroll', verifyToken, (req, res) => {
  try {
    const course = db.prepare('SELECT id FROM courses WHERE id = ? AND is_published = 1').get(req.params.id);

    if (!course) {
      return res.status(404).json({ error: 'Kurs nicht gefunden' });
    }

    const existing = db.prepare('SELECT id FROM enrollments WHERE user_id = ? AND course_id = ?').get(req.user.id, req.params.id);

    if (existing) {
      return res.status(400).json({ error: 'Bereits eingeschrieben' });
    }

    db.prepare('INSERT INTO enrollments (user_id, course_id) VALUES (?, ?)').run(req.user.id, req.params.id);

    res.status(201).json({ message: 'Erfolgreich eingeschrieben' });
  } catch (error) {
    console.error('Enroll Error:', error);
    res.status(500).json({ error: 'Einschreibung fehlgeschlagen' });
  }
});

// DELETE /api/courses/:id/enroll - Aus Kurs austragen
router.delete('/:id/enroll', verifyToken, (req, res) => {
  try {
    db.prepare('DELETE FROM enrollments WHERE user_id = ? AND course_id = ?').run(req.user.id, req.params.id);
    res.json({ message: 'Erfolgreich ausgetragen' });
  } catch (error) {
    console.error('Unenroll Error:', error);
    res.status(500).json({ error: 'Austragung fehlgeschlagen' });
  }
});

// DELETE /api/courses/:id - Kurs löschen
router.delete('/:id', verifyToken, requireTeacher, (req, res) => {
  try {
    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id);

    if (!course) {
      return res.status(404).json({ error: 'Kurs nicht gefunden' });
    }

    if (course.teacher_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Keine Berechtigung' });
    }

    db.prepare('DELETE FROM courses WHERE id = ?').run(req.params.id);

    res.json({ message: 'Kurs gelöscht' });
  } catch (error) {
    console.error('Delete Course Error:', error);
    res.status(500).json({ error: 'Löschen fehlgeschlagen' });
  }
});

export default router;
