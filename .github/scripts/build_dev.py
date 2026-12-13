# -*- coding: utf-8 -*-
"""Тестовая сборка Putevka.exe из ветки dev (запускается на GitHub Actions; см. .github/workflows/build-dev.yml).
Собирает программу тем же кодом, что и выпуск: шаг «Build Verify» берётся из release.yml дословно — все проверки
и сборка exe — и обрывается перед публикацией выпуска. Затем крепит файлы к предрелизу «dev-windows»:
кнопка обновления в программе, установщик Linux и update.ps1 смотрят только на последний выпуск (releases/latest),
поэтому тестовую сборку пользователям не предлагают."""
import os
import pathlib
import subprocess
import sys
import zipfile

sys.stdout.reconfigure(encoding="utf-8")


def release_build_code():
    """Шаг «Build Verify» из release.yml — дословно, до пункта «5.» (архивы и публикация выпуска не выполняются)."""
    y = pathlib.Path(".github/workflows/release.yml").read_text(encoding="utf-8").split("\n")
    name_line = next(i for i, ln in enumerate(y) if ln.strip().startswith("- name: Build Verify"))
    start = next(i for i in range(name_line, len(y)) if y[i].strip() == "run: |")
    block = []
    for ln in y[start + 1:]:
        if ln.strip() == "":
            block.append("")
            continue
        if len(ln) - len(ln.lstrip()) < 10:
            break
        block.append(ln[10:])
    cut = next(i for i, ln in enumerate(block) if ln.strip().startswith("# 5."))
    code = "\n".join(block[:cut])
    assert '"gh", "release"' not in code, "в блоке сборки не должно быть публикации выпуска"
    return code


def step_release_build():
    code = release_build_code()
    print("== шаг «Build Verify» из release.yml: %d строк, без публикации" % len(code.splitlines()), flush=True)
    exec(compile(code, "release.yml:BuildVerify", "exec"), {"__name__": "__main__"})


def step_portable_zip():
    """Портативный комплект: exe + portable.txt — программа работает из своей папки, ничего не устанавливает."""
    version = pathlib.Path("version.txt").read_text(encoding="utf-8").strip()
    pathlib.Path("portable.txt").write_text("", encoding="utf-8")
    with zipfile.ZipFile("putevka_windows_test_portable.zip", "w", zipfile.ZIP_DEFLATED) as z:
        z.write("dist/Putevka.exe", "Putevka.exe")
        z.write("portable.txt", "portable.txt")
        z.write("version.txt", "version.txt")
    size = pathlib.Path("dist/Putevka.exe").stat().st_size
    print("== Putevka.exe собран: %.1f МБ; портативный комплект готов" % (size / 1048576), flush=True)
    return version


def step_pre_release(version):
    """Предрелиз «dev-windows» — не последний выпуск: обновления и установщики его не предлагают."""
    tag = "dev-windows"
    sha = os.environ["DEV_SHA"]
    notes = (
        "Тестовая сборка для проверки владельцем — НЕ ВЫПУСК. Кнопка обновления в программе и установщики "
        "смотрят только на последний выпуск и эту сборку не видят.\n\n"
    "Как запустить, не трогая установленную программу: скачайте putevka_windows_test_portable.zip, "
    "распакуйте в любую папку и запустите Putevka.exe (файл portable.txt должен лежать рядом — он внутри архива). "
    "Программа работает из этой папки со своей пустой базой и ничего не устанавливает.\n\n"
    "Перед запуском закройте рабочую «Путёвку»: запущенная программа закрывает работающую копию.\n\n"
    f"Собрана из ветки dev, коммит {sha[:7]}, версия {version}."
    )
    subprocess.run(["gh", "release", "delete", tag, "--yes", "--cleanup-tag"], check=False)
    # пустой portable.txt отдельным файлом не крепится: GitHub не принимает файл нулевой длины
    # («HTTP 400: Bad Content-Length»); внутри архива он есть
    subprocess.run(["gh", "release", "create", tag, "dist/Putevka.exe", "putevka_windows_test_portable.zip",
                    "--target", sha, "--prerelease", "--latest=false",
                    "--title", f"Тестовая сборка {version} (ветка dev) — не выпуск",
                    "--notes", notes], check=True)


if __name__ == "__main__":
    step_release_build()
    step_pre_release(step_portable_zip())
    print("== готово: тестовая сборка крепится к предрелизу dev-windows", flush=True)
