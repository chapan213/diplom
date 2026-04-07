






-- Обновим даты для твоих текущих выдач
UPDATE Движения 
SET плановаяДатаВозврата = DATEADD(day, -1, GETDATE()),
    статус = 'Просрочено'
WHERE id IN (SELECT id FROM Движения WHERE датаВозврата IS NULL);