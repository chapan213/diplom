const sql = require('mssql');

const config = {
    server: 'STAY\\IMPROVISATION',
    database: 'DIPLOM',
    user: 'node_user',
    password: 'StrongP@ssw0rd2026',
    options: {
        encrypt: false,
        trustServerCertificate: true,
        enableArithAbort: true
    }
};

async function test() {
    try {
        console.log('Подключаюсь');
        let pool = await sql.connect(config);
        console.log('ПОДКЛЮЧЕНИЕ УСПЕШНО!');
        
        let result = await pool.request().query('SELECT @@VERSION as version');
        console.log('Версия SQL Server:', result.recordset[0].version);
        
        await sql.close();
    } catch (err) {
        console.log('Ошибка:');
        console.log(err);
    }
}

test();