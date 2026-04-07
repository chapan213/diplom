const express = require('express');
const session = require('express-session');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { executeQuery } = require('./config/db');

const app = express();
const port = 3000;

app.set('view engine', 'ejs');
app.use(express.static('public'));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());


const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const uploadDir = 'public/uploads/avatars';
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname);
        cb(null, 'avatar-' + uniqueSuffix + ext);
    }
});

const fileFilter = (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
        cb(null, true);
    } else {
        cb(new Error('Можно загружать только изображения'), false);
    }
};

const upload = multer({ 
    storage: storage,
    fileFilter: fileFilter,
    limits: {
        fileSize: 5 * 1024 * 1024
    }
});

app.use(session({
    secret: 'diplom-secret-key',
    resave: false,
    saveUninitialized: false,
    cookie: { 
        secure: false,
        maxAge: 1000 * 60 * 60 * 24
    }
}));

const requireAuth = (req, res, next) => {
    if (!req.session.user) {
        return res.redirect('/login');
    }
    next();
};

const requireAdmin = (req, res, next) => {
    if (!req.session.user || req.session.user.роль !== 'Администратор') {
        return res.status(403).send('Доступ запрещен');
    }
    next();
};

app.use((req, res, next) => {
    res.locals.user = req.session.user;
    next();
});

// Регистрация
app.get('/register', (req, res) => {
    res.render('register', { error: null, success: null });
});

app.post('/register', async (req, res) => {
    const { фио, отдел, табельныйНомер, должность, телефон, email, логин, пароль } = req.body;
    
    try {
        const existingUser = await executeQuery(`
            SELECT * FROM Пользователи WHERE логин = '${логин}'
        `);
        
        if (existingUser.length > 0) {
            return res.render('register', { 
                error: 'Пользователь с таким логином уже существует', 
                success: null 
            });
        }
        
        const existingTabNumber = await executeQuery(`
            SELECT * FROM Сотрудники WHERE табельныйНомер = '${табельныйНомер}'
        `);
        
        if (existingTabNumber.length > 0) {
            return res.render('register', { 
                error: 'Сотрудник с таким табельным номером уже существует', 
                success: null 
            });
        }
        
        const newEmployee = await executeQuery(`
            INSERT INTO Сотрудники (фио, отдел, табельныйНомер, должность, телефон, email, активен)
            OUTPUT INSERTED.id
            VALUES ('${фио}', '${отдел}', '${табельныйНомер}', '${должность || ''}', '${телефон || ''}', '${email}', 1)
        `);
        
        const сотрудникId = newEmployee[0].id;
        
        await executeQuery(`
            INSERT INTO Пользователи (сотрудникId, логин, пароль, роль, email)
            VALUES (${сотрудникId}, '${логин}', '${пароль}', 'Сотрудник', '${email}')
        `);
        
        res.render('register', { 
            error: null, 
            success: '✅ Регистрация успешна! Сейчас вы будете перенаправлены на страницу входа...' 
        });
        
    } catch (err) {
        console.error(err);
        res.render('register', { 
            error: 'Ошибка при регистрации: ' + err.message, 
            success: null 
        });
    }
});

// Вход
app.get('/login', (req, res) => {
    if (req.session.user) {
        return res.redirect('/');
    }
    res.render('login', { error: null });
});

app.post('/login', async (req, res) => {
    const { логин, пароль } = req.body;
    
    try {
        await executeQuery(`
    UPDATE Движения 
    SET статус = 'Просрочено'
    WHERE датаВозврата IS NULL 
      AND плановаяДатаВозврата < GETDATE()
      AND статус != 'Просрочено'
`);
        
        const users = await executeQuery(`
            SELECT 
                п.*,
                с.фио,
                с.отдел,
                с.должность,
                с.фото_url as сотрудник_фото
            FROM Пользователи п
            LEFT JOIN Сотрудники с ON п.сотрудникId = с.id
            WHERE п.логин = '${логин}'
        `);
        
        if (users.length === 0) {
            return res.render('login', { error: 'Неверный логин или пароль' });
        }
        
        const user = users[0];
        
        if (пароль !== user.пароль) {
            return res.render('login', { error: 'Неверный логин или пароль' });
        }

        req.session.user = {
            id: user.id,
            логин: user.логин,
            сотрудникId: user.сотрудникId,
            фио: user.фио || user.логин,
            роль: user.роль,
            аватар_url: user.роль === 'Администратор' ? user.аватар_url : user.сотрудник_фото
        };
        
        await executeQuery(`
            UPDATE Пользователи 
            SET последний_вход = GETDATE() 
            WHERE id = ${user.id}
        `);
        
        res.redirect('/');
        
    } catch (err) {
        console.error('Ошибка при входе:', err);
        res.render('login', { error: 'Ошибка сервера' });
    }
});

// Выход
app.get('/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error('Ошибка при выходе:', err);
        }
        res.redirect('/login');
    });
});

// Главная страница
app.get('/', requireAuth, async (req, res) => {
    try {
        await executeQuery(`
    UPDATE Движения 
    SET статус = 'Просрочено'
    WHERE датаВозврата IS NULL 
      AND плановаяДатаВозврата < GETDATE()
      AND статус != 'Просрочено'
`);
        
        let query;
        
        if (req.session.user.роль === 'Администратор') {
            query = `
                SELECT 
                    д.id as ДвижениеId,
                    с.id as СотрудникId,
                    с.фио AS Сотрудник,
                    п.наименование AS Предмет,
                    д.датаВыдачи,
                    д.плановаяДатаВозврата,
                    д.статус
                FROM Движения д
                JOIN Сотрудники с ON д.сотрудникId = с.id
                JOIN Предметы п ON д.предметId = п.id
                WHERE д.датаВозврата IS NULL
                ORDER BY д.плановаяДатаВозврата
            `;
        } else {
            query = `
                SELECT 
                    д.id as ДвижениеId,
                    с.фио AS Сотрудник,
                    п.наименование AS Предмет,
                    д.датаВыдачи,
                    д.плановаяДатаВозврата,
                    д.статус
                FROM Движения д
                JOIN Сотрудники с ON д.сотрудникId = с.id
                JOIN Предметы п ON д.предметId = п.id
                WHERE д.датаВозврата IS NULL 
                  AND д.сотрудникId = ${req.session.user.сотрудникId}
                ORDER BY д.плановаяДатаВозврата
            `;
        }
        
        const items = await executeQuery(query);
        res.render('index', { items });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

// Список предметов
app.get('/items', requireAuth, async (req, res) => {
    try {
        const query = `
            SELECT 
                п.наименование,
                тп.название AS тип,
                п.инвентарныйНомер,
                сп.название AS статус,
                п.статусId
            FROM Предметы п
            JOIN ТипыПредметов тп ON п.типId = тп.id
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            ORDER BY п.наименование
        `;
        
        const items = await executeQuery(query);
        res.render('items', { items });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

// Страница взятия предмета
app.get('/take-item', requireAuth, async (req, res) => {
    try {
        const itemsQuery = `
            SELECT 
                п.id,
                п.наименование,
                п.инвентарныйНомер,
                сп.название AS статус,
                п.макс_срок_дней
            FROM Предметы п
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            ORDER BY п.наименование
        `;
        
        const items = await executeQuery(itemsQuery);
        
        res.render('take-item', { 
            items,
            error: null,
            success: null
        });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

app.post('/take-item', requireAuth, async (req, res) => {
    const { предметId, датаВозврата } = req.body;
    const сотрудникId = req.session.user.сотрудникId;
    
    try {
        const itemCheck = await executeQuery(`
            SELECT 
                п.*,
                сп.название as статус_название
            FROM Предметы п
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            WHERE п.id = ${предметId}
        `);
        
        if (itemCheck.length === 0) {
            const items = await executeQuery(`
                SELECT 
                    п.id,
                    п.наименование,
                    п.инвентарныйНомер,
                    сп.название AS статус,
                    п.макс_срок_дней
                FROM Предметы п
                JOIN СтатусыПредметов сп ON п.статусId = сп.id
                ORDER BY п.наименование
            `);
            
            return res.render('take-item', { 
                items,
                error: 'Предмет не найден',
                success: null
            });
        }
        
        const item = itemCheck[0];
        
        if (item.статус_название !== 'В наличии') {
            const items = await executeQuery(`
                SELECT 
                    п.id,
                    п.наименование,
                    п.инвентарныйНомер,
                    сп.название AS статус,
                    п.макс_срок_дней
                FROM Предметы п
                JOIN СтатусыПредметов сп ON п.статусId = сп.id
                ORDER BY п.наименование
            `);
            
            return res.render('take-item', { 
                items,
                error: 'Этот предмет сейчас недоступен для выдачи',
                success: null
            });
        }
        
        let plannedReturnDate;
        if (датаВозврата) {
            plannedReturnDate = датаВозврата;
        } else {
            const today = new Date();
            today.setDate(today.getDate() + item.макс_срок_дней);
            const year = today.getFullYear();
            const month = String(today.getMonth() + 1).padStart(2, '0');
            const day = String(today.getDate()).padStart(2, '0');
            plannedReturnDate = `${year}-${month}-${day}`;
        }
        
        await executeQuery(`
            INSERT INTO Движения (сотрудникId, предметId, датаВыдачи, плановаяДатаВозврата, статус)
            VALUES (${сотрудникId}, ${предметId}, GETDATE(), '${plannedReturnDate}', 'Выдано')
        `);
        
        await executeQuery(`
            UPDATE Предметы 
            SET статусId = (SELECT id FROM СтатусыПредметов WHERE название = 'Выдан')
            WHERE id = ${предметId}
        `);
        
        const items = await executeQuery(`
            SELECT 
                п.id,
                п.наименование,
                п.инвентарныйНомер,
                сп.название AS статус,
                п.макс_срок_дней
            FROM Предметы п
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            ORDER BY п.наименование
        `);
        
        res.render('take-item', { 
            items,
            error: null,
            success: '✅ Предмет успешно получен!'
        });
        
    } catch (err) {
        console.error(err);
        const items = await executeQuery(`
            SELECT 
                п.id,
                п.наименование,
                п.инвентарныйНомер,
                сп.название AS статус,
                п.макс_срок_дней
            FROM Предметы п
            JOIN СтатусыПредметов сп ON п.статусId = сп.id
            ORDER BY п.наименование
        `);
        
        res.render('take-item', { 
            items,
            error: 'Ошибка при оформлении: ' + err.message,
            success: null
        });
    }
});

// Список сотрудников 
app.get('/employees', requireAuth, requireAdmin, async (req, res) => {
    try {
        const query = `
            SELECT 
                с.id,
                с.фио,
                с.отдел,
                с.должность,
                с.табельныйНомер,
                с.телефон,
                с.email,
                с.фото_url,
                п.логин,
                п.роль,
                COALESCE((
                    SELECT COUNT(*) 
                    FROM Движения д 
                    WHERE д.сотрудникId = с.id
                ), 0) AS всего_брали,
                COALESCE((
                    SELECT COUNT(*) 
                    FROM Движения д 
                    WHERE д.сотрудникId = с.id AND д.датаВозврата IS NULL
                ), 0) AS вещей_на_руках
            FROM Сотрудники с
            LEFT JOIN Пользователи п ON с.id = п.сотрудникId
            WHERE с.активен = 1
            ORDER BY с.фио
        `;
        
        const employees = await executeQuery(query);
        res.render('employees', { employees });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

// Детальная информация о сотруднике 
app.get('/employee/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const employeeId = req.params.id;
        
        const employeeQuery = `
            SELECT 
                с.id,
                с.фио,
                с.отдел,
                с.должность,
                с.табельныйНомер,
                с.телефон,
                с.email,
                с.фото_url,
                п.логин,
                п.роль
            FROM Сотрудники с
            LEFT JOIN Пользователи п ON с.id = п.сотрудникId
            WHERE с.id = ${employeeId}
        `;
        
        const itemsQuery = `
            SELECT 
                п.наименование AS Предмет,
                д.датаВыдачи,
                д.плановаяДатаВозврата,
                д.датаВозврата,
                д.статус
            FROM Движения д
            JOIN Предметы п ON д.предметId = п.id
            WHERE д.сотрудникId = ${employeeId}
            ORDER BY д.датаВыдачи DESC
        `;
        
        const statsQuery = `
            SELECT 
                COUNT(*) as всего,
                SUM(CASE WHEN датаВозврата IS NULL THEN 1 ELSE 0 END) as на_руках,
                SUM(CASE WHEN статус = 'Просрочено' THEN 1 ELSE 0 END) as просрочено
            FROM Движения 
            WHERE сотрудникId = ${employeeId}
        `;
        
        const [employee] = await executeQuery(employeeQuery);
        const items = await executeQuery(itemsQuery);
        const statsResult = await executeQuery(statsQuery);
        const stats = statsResult[0] || { всего: 0, на_руках: 0, просрочено: 0 };
        
        res.render('employee-detail', { employee, items, stats });
    } catch (err) {
        res.send('Ошибка: ' + err.message);
    }
});

// Профиль пользователя
app.get('/profile', requireAuth, async (req, res) => {
    try {
        if (req.session.user.роль === 'Администратор') {
            const adminQuery = `
                SELECT 
                    id,
                    логин,
                    роль,
                    аватар_url
                FROM Пользователи 
                WHERE id = ${req.session.user.id}
            `;
            
            const adminData = await executeQuery(adminQuery);
            
            if (adminData.length > 0) {
                req.session.user.аватар_url = adminData[0].аватар_url;
            }
            
            const statsQuery = `
                SELECT 
                    (SELECT COUNT(*) FROM Сотрудники WHERE активен = 1) as всего_сотрудников,
                    (SELECT COUNT(*) FROM Предметы WHERE статусId = 1) as всего_предметов,
                    (SELECT COUNT(*) FROM Движения WHERE датаВозврата IS NULL) as активных_выдач
            `;
            
            const statsResult = await executeQuery(statsQuery);
            const stats = statsResult[0] || { всего_сотрудников: 0, всего_предметов: 0, активных_выдач: 0 };
            
            return res.render('profile', { 
                user: req.session.user,
                stats,
                employee: null,
                items: null
            });
        }
        
        const сотрудникId = req.session.user.сотрудникId;
        
        const employeeQuery = `
            SELECT 
                id,
                фио,
                отдел,
                должность,
                табельныйНомер,
                телефон,
                email,
                фото_url
            FROM Сотрудники 
            WHERE id = ${сотрудникId}
        `;
        
        const employees = await executeQuery(employeeQuery);
        
        if (employees.length === 0) {
            return res.status(404).send('Сотрудник не найден');
        }
        
        const employee = employees[0];
        
        const statsQuery = `
            SELECT 
                COUNT(*) as всего,
                SUM(CASE WHEN датаВозврата IS NULL THEN 1 ELSE 0 END) as на_руках,
                SUM(CASE WHEN статус = 'Просрочено' THEN 1 ELSE 0 END) as просрочено
            FROM Движения 
            WHERE сотрудникId = ${сотрудникId}
        `;
        
        const statsResult = await executeQuery(statsQuery);
        const stats = statsResult[0] || { всего: 0, на_руках: 0, просрочено: 0 };
        
        const itemsQuery = `
            SELECT 
                п.наименование AS Предмет,
                д.датаВыдачи,
                д.плановаяДатаВозврата,
                д.датаВозврата,
                д.статус
            FROM Движения д
            JOIN Предметы п ON д.предметId = п.id
            WHERE д.сотрудникId = ${сотрудникId}
            ORDER BY д.датаВыдачи DESC
        `;
        
        const items = await executeQuery(itemsQuery);
        
        res.render('profile', { 
            user: req.session.user,
            employee, 
            stats, 
            items 
        });
        
    } catch (err) {
        console.error('Ошибка в profile:', err);
        res.status(500).send('Ошибка сервера: ' + err.message);
    }
});

// Загрузка аватара
app.post('/upload-avatar', requireAuth, upload.single('avatar'), async (req, res) => {
    try {
        if (!req.file) {
            return res.redirect('/profile?error=Файл не выбран');
        }

        const avatarUrl = '/uploads/avatars/' + req.file.filename;

        if (req.session.user.роль === 'Администратор') {
            await executeQuery(`
                UPDATE Пользователи 
                SET аватар_url = '${avatarUrl}'
                WHERE id = ${req.session.user.id}
            `);
            
            req.session.user.аватар_url = avatarUrl;
            
        } else {
            await executeQuery(`
                UPDATE Сотрудники 
                SET фото_url = '${avatarUrl}'
                WHERE id = ${req.session.user.сотрудникId}
            `);
            
            req.session.user.аватар_url = avatarUrl;
        }

        req.session.save((err) => {
            if (err) {
                console.error('Ошибка при сохранении сессии:', err);
            }
            res.redirect('/profile');
        });
        
    } catch (err) {
        console.error(err);
        res.redirect('/profile?error=Ошибка при загрузке');
    }
});

// Возврат предмета
app.post('/return-item', requireAuth, async (req, res) => {
    const { движениеId } = req.body;
    const userId = req.session.user.id;
    const userRole = req.session.user.роль;
    
    try {
        const movementQuery = `
            SELECT 
                д.*,
                с.фио as сотрудник_фио,
                п.наименование as предмет_название
            FROM Движения д
            JOIN Сотрудники с ON д.сотрудникId = с.id
            JOIN Предметы п ON д.предметId = п.id
            WHERE д.id = ${движениеId}
        `;
        
        const movements = await executeQuery(movementQuery);
        
        if (movements.length === 0) {
            return res.status(404).json({ error: 'Запись не найдена' });
        }
        
        const movement = movements[0];
        
        if (userRole !== 'Администратор' && movement.сотрудникId !== req.session.user.сотрудникId) {
            return res.status(403).json({ error: 'Нет прав для возврата этого предмета' });
        }
        
        await executeQuery(`
            UPDATE Движения 
            SET датаВозврата = GETDATE(), 
                статус = 'Возвращено'
            WHERE id = ${движениеId}
        `);
        
        await executeQuery(`
            UPDATE Предметы 
            SET статусId = (SELECT id FROM СтатусыПредметов WHERE название = 'В наличии')
            WHERE id = ${movement.предметId}
        `);
        
        res.json({ success: true, message: 'Предмет успешно возвращен' });
        
    } catch (err) {
        console.error('Ошибка при возврате:', err);
        res.status(500).json({ error: err.message });
    }
});

// Редактирование сотрудника 
app.get('/employee/edit/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const employeeId = req.params.id;
        
        const employeeQuery = `
            SELECT 
                с.id,
                с.фио,
                с.отдел,
                с.должность,
                с.табельныйНомер,
                с.телефон,
                с.email,
                с.фото_url,
                п.логин,
                п.роль
            FROM Сотрудники с
            LEFT JOIN Пользователи п ON с.id = п.сотрудникId
            WHERE с.id = ${employeeId}
        `;
        
        const employees = await executeQuery(employeeQuery);
        
        if (employees.length === 0) {
            return res.status(404).send('Сотрудник не найден');
        }
        
        const employee = employees[0];
        
        res.render('employee-edit', { employee, error: null, success: null });
        
    } catch (err) {
        console.error('Ошибка при загрузке сотрудника:', err);
        res.status(500).send('Ошибка сервера');
    }
});

// Обновление данных сотрудника
app.post('/employee/edit/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const employeeId = req.params.id;
        const { фио, отдел, должность, табельныйНомер, телефон, email, логин } = req.body;
        
        await executeQuery(`
            UPDATE Сотрудники 
            SET фио = '${фио}',
                отдел = '${отдел}',
                должность = '${должность || ''}',
                табельныйНомер = '${табельныйНомер}',
                телефон = '${телефон || ''}',
                email = '${email}'
            WHERE id = ${employeeId}
        `);
        
        await executeQuery(`
            UPDATE Пользователи 
            SET логин = '${логин}'
            WHERE сотрудникId = ${employeeId}
        `);
        
        res.redirect('/employee/' + employeeId + '?success=Данные успешно обновлены');
        
    } catch (err) {
        console.error('Ошибка при обновлении:', err);
        
        const employeeQuery = `
            SELECT 
                с.id,
                с.фио,
                с.отдел,
                с.должность,
                с.табельныйНомер,
                с.телефон,
                с.email,
                с.фото_url,
                п.логин,
                п.роль
            FROM Сотрудники с
            LEFT JOIN Пользователи п ON с.id = п.сотрудникId
            WHERE с.id = ${employeeId}
        `;
        
        const employees = await executeQuery(employeeQuery);
        const employee = employees[0];
        
        res.render('employee-edit', { 
            employee, 
            error: 'Ошибка при обновлении: ' + err.message,
            success: null 
        });
    }
});

// Удаление сотрудника
app.post('/employee/delete/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
        const employeeId = req.params.id;
        
        const activeIssues = await executeQuery(`
            SELECT COUNT(*) as count 
            FROM Движения 
            WHERE сотрудникId = ${employeeId} AND датаВозврата IS NULL
        `);
        
        if (activeIssues[0].count > 0) {
            return res.status(400).json({ 
                error: 'Нельзя удалить сотрудника с активными выдачами' 
            });
        }
        
        await executeQuery(`
            DELETE FROM Движения WHERE сотрудникId = ${employeeId}
        `);
        
        await executeQuery(`
            DELETE FROM Пользователи WHERE сотрудникId = ${employeeId}
        `);
        
        await executeQuery(`
            DELETE FROM Сотрудники WHERE id = ${employeeId}
        `);
        
        res.json({ success: true, message: 'Сотрудник успешно удален' });
        
    } catch (err) {
        console.error('Ошибка при удалении:', err);
        res.status(500).json({ error: err.message });
    }
});

// Получение следующего инвентарного номера
async function getNextInventoryNumber() {
    const query = `
        SELECT TOP 1 инвентарныйНомер 
        FROM Предметы 
        WHERE инвентарныйНомер LIKE 'ИН-%' 
        ORDER BY CAST(SUBSTRING(инвентарныйНомер, 4, LEN(инвентарныйНомер)) AS INT) DESC
    `;
    
    const result = await executeQuery(query);
    
    if (result.length === 0) {
        return 'ИН-001';
    }
    
    const lastNumber = result[0].инвентарныйНомер;
    const numPart = parseInt(lastNumber.substring(3));
    const nextNum = numPart + 1;
    return 'ИН-' + String(nextNum).padStart(3, '0');
}

// Страница добавления предмета
app.get('/item/add', requireAuth, requireAdmin, async (req, res) => {
    try {
        const typesQuery = `
            SELECT id, название FROM ТипыПредметов ORDER BY название
        `;
        
        const types = await executeQuery(typesQuery);
        
        const nextNumber = await getNextInventoryNumber();
        
        res.render('item-add', { 
            types, 
            nextNumber,
            error: null,
            success: null
        });
        
    } catch (err) {
        console.error('Ошибка при загрузке формы:', err);
        res.status(500).send('Ошибка сервера');
    }
});

// Добавление предмета
app.post('/item/add', requireAuth, requireAdmin, async (req, res) => {
    try {
        const { наименование, типId, макс_срок_дней } = req.body;
        
        const инвентарныйНомер = await getNextInventoryNumber();
        
        await executeQuery(`
            INSERT INTO Предметы (наименование, типId, инвентарныйНомер, статусId, датаСоздания, макс_срок_дней)
            VALUES ('${наименование}', ${типId}, '${инвентарныйНомер}', 1, GETDATE(), ${макс_срок_дней || 14})
        `);
        
        const types = await executeQuery(`SELECT id, название FROM ТипыПредметов ORDER BY название`);
        
        const nextNumber = await getNextInventoryNumber();
        
        res.render('item-add', { 
            types, 
            nextNumber,
            error: null,
            success: '✅ Предмет успешно добавлен с номером ' + инвентарныйНомер
        });
        
    } catch (err) {
        console.error('Ошибка при добавлении предмета:', err);
        
        const types = await executeQuery(`SELECT id, название FROM ТипыПредметов ORDER BY название`);
        const nextNumber = await getNextInventoryNumber();
        
        res.render('item-add', { 
            types, 
            nextNumber,
            error: 'Ошибка при добавлении: ' + err.message,
            success: null
        });
    }
});

// Запуск сервера
app.listen(port, () => {
    console.log(`🚀 Сервер запущен на http://localhost:${port}`);
});