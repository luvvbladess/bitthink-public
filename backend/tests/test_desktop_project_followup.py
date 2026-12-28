from app.services.orchestrator_policy import ValidationState
from app.services.desktop_validation import desktop_check


def record(state, command, status=0, output='ℹ tests 6'):
    state.observe('desktop_run_command', {'command': command}, f'{output}\nКод завершения: {status}')


def test_powershell_test_tail_counts_after_edit():
    state = ValidationState()
    state.observe('workspace_edit', {'path': 'cli.js'}, 'Сохранён cli.js')
    record(state, 'node --test 2>&1 | Select-Object -Last 14')
    assert state.checked_after_write and not state.failed


def test_repaired_test_has_same_identity_with_a_different_log_tail():
    state = ValidationState()
    record(state, 'npm.cmd test 2>&1 | Select-Object -Last 20', 1)
    assert state.failed
    state.observe('workspace_edit', {'path': 'cli.js'}, 'Сохранён cli.js')
    record(state, 'npm.cmd test')
    assert state.checked_after_write and not state.failed


def test_only_allow_output_formatting():
    for text in ['npm test | echo ok', 'node --test; exit 0', 'node --test 2>&1 | Select-Object -Last 10; exit 0',
                 'Write-Host "npm test" 2>&1', 'npm test | Select-Object -Last 0', 'node --test | node other.js']:
        assert not desktop_check(text)
    state = ValidationState()
    state.observe('workspace_edit', {'path': 'cli.js'}, 'Сохранён cli.js')
    record(state, 'node --test 2>&1 | Select-Object -Last 14', output='ℹ tests 0')
    assert not state.checked_after_write


def test_summary_includes_previous_writer_when_verifier_did_not_edit():
    from app.config import get_settings  # noqa: F401
    import director_router as dr
    journal = [{'code_written': True}, {'status': 'ok', 'code_change_checked': True,
                                         'result': 'Проверил. Ничего не переписывал.'}]
    answer = dr._patch_answer(journal[-1], journal[:-1])
    assert 'изменения' in answer.lower() and 'Проверил.' in answer
    assert dr._patch_answer(journal[-1], []) == journal[-1]['result']
