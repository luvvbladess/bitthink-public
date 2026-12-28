from app.services.answer_quality import answer_quality_note, interactive_note


def test_formats():
    for task, marker in [('Покажи маршрут на карте', 'map:'), ('Построй график', 'chart:'), ('Схема запуска', 'diagram:'), ('Посчитай 15% от суммы', 'calculator:'), ('Где купить ноутбук', 'bitthink-card'), ('Покажи фото города', 'GALLERY')]:
        for chat in [True, False]:
            assert marker in answer_quality_note(task, chat=chat)


def test_quiet():
    for task in ['Привет', 'График только текстом', 'Напиши код калькулятора', 'Сделай диаграмму в report.xlsx']:
        assert not interactive_note(task)
