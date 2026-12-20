#!/usr/bin/env python3
import os
import signal
import stat
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path
from urllib.parse import quote, unquote, urlencode, urlsplit


def deadline_reached(signum, frame):
    raise TimeoutError


def main():
    print("STARTED", flush=True)
    signal.signal(signal.SIGALRM, deadline_reached)
    signal.alarm(3700)
    os.umask(0o077)
    repo = Path(__file__).resolve().parent.parent
    config = repo / ".env.neon-backup.local"
    if not config.is_file() or config.is_symlink():
        raise RuntimeError("Не найден локальный файл .env.neon-backup.local.")
    info = config.stat()
    if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
        raise RuntimeError("Файл .env.neon-backup.local должен принадлежать вам и иметь права 600.")
    result = subprocess.run(
        ["git", "-C", str(repo), "check-ignore", "--no-index", "-q", str(config)],
        timeout=10,
    )
    tracked = subprocess.run(
        ["git", "-C", str(repo), "ls-files", "--error-unmatch", str(config)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10,
    )
    if result.returncode != 0 or tracked.returncode == 0:
        raise RuntimeError("Файл подключения должен быть исключён из Git и не отслеживаться.")
    settings = {}
    for line in config.read_text().splitlines():
        key, separator, value = line.partition("=")
        if separator:
            settings[key.strip()] = value.strip().strip("\"'")
    parsed = urlsplit(settings.get("NEON_BACKUP_DATABASE_URL", ""))
    host = (parsed.hostname or "").replace("-pooler.", ".")
    user = unquote(parsed.username or "")
    password = unquote(parsed.password or "")
    database = unquote(parsed.path.lstrip("/"))
    port = str(parsed.port or 5432)
    if parsed.scheme not in ("postgres", "postgresql") or not host.endswith(".neon.tech"):
        raise RuntimeError("В файле подключения ожидается адрес PostgreSQL в Neon.")
    if not user or not password or not database or any(c in password + user + database for c in "\r\n\x00"):
        raise RuntimeError("В сохранённом подключении отсутствуют или некорректны реквизиты.")
    options = urlencode({
        "sslmode": "verify-full", "sslrootcert": "system",
        "channel_binding": "require", "connect_timeout": "15",
    })
    connection = f"postgresql://{quote(user, safe='')}@{host}:{port}/{quote(database, safe='')}?{options}"
    fields = [host, port, database, user, password]
    passfile = ":".join(value.replace("\\", "\\\\").replace(":", "\\:") for value in fields) + "\n"
    container = "dailybrief-pg18"
    running = subprocess.run(
        ["podman", "inspect", "--format", "{{.State.Running}}", container],
        capture_output=True, timeout=15,
    )
    if running.returncode != 0 or running.stdout.strip() != b"true":
        raise RuntimeError("Локальный контейнер dailybrief-pg18 не запущен. Запустите его и повторите.")
    output = repo.parent / "backups" / "neon"
    if output.is_symlink():
        raise RuntimeError("Папка бэкапов не должна быть символической ссылкой.")
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    inside_git = subprocess.run(
        ["git", "-C", str(output), "rev-parse", "--show-toplevel"],
        capture_output=True, timeout=10,
    )
    if inside_git.returncode == 0:
        raise RuntimeError("Бэкапы нельзя сохранять внутри Git-репозитория.")
    if output.stat().st_uid != os.getuid():
        raise RuntimeError("Папка бэкапов должна принадлежать вам.")
    output.chmod(0o700)
    command = '''set -eu
umask 077
pass_dir=$(mktemp -d /tmp/dailybrief-neon-pass.XXXXXXXX)
trap 'rm -f "$pass_dir/pgpass"; rmdir "$pass_dir"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
cat > "$pass_dir/pgpass"
export PGPASSFILE="$pass_dir/pgpass"
timeout 1800 pg_dump --no-password --format=custom --lock-wait-timeout=15s --dbname="$1"
'''
    print("Скачиваю бэкап рабочей БД Neon. Пароль загружен автоматически.", flush=True)
    with tempfile.TemporaryDirectory(prefix=".partial-", dir=output) as temporary:
        partial = Path(temporary) / "backup.dump"
        with partial.open("xb") as archive:
            result = subprocess.run(
                ["podman", "exec", "-i", container, "sh", "-c", command, "sh", connection],
                input=passfile.encode(), stdout=archive, stderr=subprocess.PIPE, timeout=1830,
            )
            archive.flush()
            os.fsync(archive.fileno())
        if result.returncode != 0:
            raise RuntimeError("Не удалось скачать бэкап. Проверьте сеть, доступ и сохранённый пароль Neon. Незавершённый файл удалён.")
        with partial.open("rb", buffering=0) as archive:
            if archive.read(5) != b"PGDMP":
                raise RuntimeError("Полученный файл не является архивом PostgreSQL.")
            archive.seek(0)
            print("Проверяю чтение всех данных архива без восстановления в БД…", flush=True)
            result = subprocess.run(
                ["podman", "exec", "-i", container, "timeout", "1800", "pg_restore", "--file=/dev/null"],
                stdin=archive, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=1830,
            )
        if result.returncode != 0:
            raise RuntimeError("Архив не прошёл проверку чтения. Незавершённый файл удалён.")
        stamp = datetime.now().astimezone().strftime("%Y-%m-%d_%H-%M-%S_%f%z")
        destination = output / f"dailybrief-neon-{stamp}.dump"
        os.rename(partial, destination)
    print(f"ГОТОВО: {destination}")
    print(f"Размер: {destination.stat().st_size / 1024 / 1024:.2f} МБ. Права доступа: 600.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Отменено. Готовый бэкап не создан.", file=sys.stderr)
        sys.exit(130)
    except (subprocess.TimeoutExpired, TimeoutError):
        print("Превышено время ожидания. Готовый бэкап не создан.", file=sys.stderr)
        sys.exit(124)
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("Не удалось создать бэкап. Проверьте локальный файл подключения, его права 600, сеть и контейнер dailybrief-pg18.", file=sys.stderr)
        sys.exit(1)
