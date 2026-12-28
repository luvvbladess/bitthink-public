import asyncio
import json
import os
import subprocess
from pathlib import Path

import pytest

from app.services.desktop_apps import launch_command, offered_desktop_apps, run_desktop_app
from app.services.desktop_context import desktop_capabilities, desktop_executor, desktop_mode
from app.services.code_change_policy import CODE_EDIT_TOOLS


def test_director_launch():
    calls = []
    async def execute(name, args):
        calls.append((name, args))
        return 'pid'
    mode = desktop_mode.set('director')
    caps = desktop_capabilities.set(frozenset({'desktop_inspect', 'desktop_capture', 'desktop_image_inspect'}))
    bridge = desktop_executor.set(execute)
    try:
        assert {'desktop_launch', 'desktop_inspect', 'desktop_capture', 'desktop_image_inspect'} <= offered_desktop_apps() & CODE_EDIT_TOOLS
        assert asyncio.run(run_desktop_app('desktop_launch', {'exe': "a'b.exe", 'args': ['.', '$x']}, 1)) == 'pid'
        name, args = calls[0]
        assert name == 'desktop_run_command' and args['timeout_ms'] == 10000
        assert "'a''b.exe'" in args['command'] and "'. $x'" in args['command']
        assert '-Wait' not in args['command']
        desktop_mode.set('chat')
        assert not offered_desktop_apps()
    finally:
        desktop_executor.reset(bridge)
        desktop_capabilities.reset(caps)
        desktop_mode.reset(mode)


@pytest.mark.parametrize('exe,args', [('a.ps1', []), ('x.exe', ['a\nb']), ('x.exe', 'oops')])
def test_bad_launch(exe, args):
    with pytest.raises(ValueError):
        launch_command(exe, args)


@pytest.mark.skipif(os.name != 'nt', reason='Windows PowerShell')
def test_returns_while_window_process_is_alive(tmp_path):
    exe = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    command = launch_command(str(exe), ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
                                        '-Command', 'Start-Sleep -Seconds 8'])
    result = subprocess.run([str(exe), '-NoProfile', '-NonInteractive', '-Command', command],
                            cwd=tmp_path, capture_output=True, timeout=6, check=True,
                            creationflags=subprocess.CREATE_NO_WINDOW)
    assert json.loads(result.stdout)['pid'] > 0


def test_foreground_electron_guard():
    from app.services.desktop_apps import blocking_electron_launch
    assert blocking_electron_launch(r"$exe = Join-Path $PWD 'node_modules\electron\dist\electron.exe'; & $exe .")
    assert blocking_electron_launch('npx electron .')
    assert not blocking_electron_launch('npm test')
    assert not blocking_electron_launch('npx electron --version')
    assert not blocking_electron_launch('npm run build; node scripts/verify.cjs')
