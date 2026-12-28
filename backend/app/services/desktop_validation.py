"""Recognize direct Windows build/test invocations, not prose or setup commands."""
import re

_CHECK = re.compile(
    r'(?ix)^(?:'
    r'(?:python(?:3|\.exe)?|py(?:\.exe)?)\s+-m\s+(?:unittest|pytest|compileall)\b|pytest(?:\.exe)?\b|'
    r'(?:npm|pnpm|yarn)(?:\.cmd)?\s+(?:run\s+)?(?:test|typecheck|build|check|lint)\b|'
    r'(?:npx(?:\.cmd)?\s+)?(?:tsc|jest|vitest|eslint)(?:\.cmd)?\b|'
    r'node(?:\.exe)?\s+(?:--test\b|[^\r\n]*\b(?:test|smoke)[-\w.]*\.[cm]?js\b)|'
    r'(?:cargo|go|dotnet)(?:\.exe)?\s+(?:test|check|build)\b|'
    r'ctest\b|cmake\s+--build\b|'
    r'javac(?:\.exe)?\s+.*(?:\.java\b|@\S+)|'
    r'java(?:\.exe)?\s+(?:-ea\b|.*(?:Tests?|JUnitCore|junit-platform-console)\b)|'
    r'(?:mvnw?|gradlew?)(?:\.cmd|\.bat)?\s+(?:\S+\s+)*(?:[\w:.-]+:)?'
    r'(?:test|check|build|verify|compile|compileJava|testClasses|assemble|package)(?:\s|$)'
    r')'
)
_EMPTY = re.compile(
    r'(?im)^\s*(?:Ran 0 tests\b|collected 0 items\b|ℹ tests 0\s*$|# tests 0\s*$|'
    r'(?:\[INFO\]\s*)?No tests (?:were |to run|found)|No test files found|'
    r'> Task [\w:-]*:test NO-SOURCE|Total tests:\s*0\b|No test is available in )'
)


# PowerShell preserves the native process exit code through Select-Object -Last.
# Never discard arbitrary pipelines, command chaining or redirects to files.
_TAIL = re.compile(r'(?i)[ \t]*\|[ \t]*Select-Object[ \t]+-Last[ \t]+[1-9]\d*[ \t]*$')
_MERGE = re.compile(r'[ \t]+2>&1$')


def desktop_invocation(command):
    return _MERGE.sub('', _TAIL.sub('', command.strip()).rstrip()).rstrip()


def desktop_check(command):
    command = desktop_invocation(command)
    if re.search(r'[;\r\n|&<>\x60$#]|\s(?:--help|--version|-version|--dry-run|--collect-only|-DskipTests)\b', command, re.I):
        return False
    return bool(_CHECK.match(command.removeprefix('.\\').removeprefix('./')))


def empty_check(result):
    return bool(_EMPTY.search(str(result)))
