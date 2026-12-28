import pytest

from app.services.orchestrator_policy import ValidationState


def saved():
    state = ValidationState()
    state.observe('workspace_edit', {'path': 'src/Calculator.java'}, 'Сохранён src/Calculator.java')
    return state


def observe(state, command, status=0, output=''):
    state.observe('desktop_run_command', {'command': command}, f'{output}\nКод завершения: {status}')


@pytest.mark.parametrize('command', [
    'javac -encoding UTF-8 Calculator.java', 'java -ea Calculator', 'java -cp out CalculatorTest',
    'mvn.cmd -B clean verify', r'.\mvnw.cmd test', r'.\gradlew.bat :app:test', 'gradle build',
    'npm.cmd test', 'npm run typecheck', 'pnpm test', 'node --test', 'npx tsc --noEmit',
    'dotnet test', 'python -m pytest -q', 'python -m unittest', 'cargo test', 'go test ./...',
])
def test_command_after_last_save(command):
    state = saved()
    observe(state, command, 1)
    assert state.failed and not state.checked_after_write
    observe(state, 'bit-runtime install jdk21')
    assert state.failed
    observe(state, command)
    assert not state.failed and state.checked_after_write
    state.observe('workspace_edit', {'path': 'other.java'}, 'Сохранён other.java')
    assert not state.checked_after_write


@pytest.mark.parametrize('command', [
    'javac -version', 'java --version', 'dotnet --list-sdks', 'bit-runtime list', 'bit-runtime install maven',
    'echo npm test', 'Write-Output "javac Main.java"', 'npm test; exit 0', 'mvn test -DskipTests',
    'pytest --collect-only', 'gradle test --dry-run',
])
def test_non_checks(command):
    state = saved()
    observe(state, command)
    assert not state.checked_after_write


@pytest.mark.parametrize('output', ['Ran 0 tests', '# tests 0', '[INFO] No tests to run.', '> Task :test NO-SOURCE'])
def test_empty_results(output):
    state = saved()
    observe(state, 'npm test', output=output)
    assert not state.checked_after_write


def test_compilation_does_not_clear_a_failed_test():
    state = saved()
    observe(state, 'java -ea Calculator', 1)
    observe(state, 'javac Calculator.java')
    assert state.failed
    observe(state, 'java -ea Calculator')
    assert not state.failed and state.checked_after_write
