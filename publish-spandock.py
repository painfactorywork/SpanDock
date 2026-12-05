"""Publish a signed Windows build and its source to separate GitHub repositories."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import quote

OWNER = "painfactorywork"
API = "https://api.github.com"
PUBLIC = f"{API}/repos/{OWNER}/SpanDock"
PRIVATE = f"{API}/repos/{OWNER}/SpanDock-source"
SOURCE = Path(__file__).resolve().parent
SOURCE_PATHS = (
    ".gitignore", ".github/workflows/build-linux.yml", "README.md",
    "build-windows.ps1", "publish-spandock.py", "make-update-manifest.ps1",
    "THIRD_PARTY_NOTICES.md", "migration-layout.json", "src", "bridge",
    "vendor/systray-util", "tests", "src-tauri/src", "src-tauri/icons",
    "src-tauri/windows", "src-tauri/capabilities", "src-tauri/build.rs",
    "src-tauri/Cargo.toml", "src-tauri/Cargo.lock", "src-tauri/tauri.conf.json",
    "src-tauri/tauri.linux.conf.json", "src-tauri/tauri.windows.conf.json",
)


def git(*args, input_text=None, check=True):
    return subprocess.run(
        ["git", *args], cwd=SOURCE, input=input_text, capture_output=True,
        encoding="utf-8", errors="replace", check=check,
        env=dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never"),
    )


def github_token():
    credentials = git(
        "credential", "fill", check=False,
        input_text=f"protocol=https\nhost=github.com\nusername={OWNER}\n\n",
    )
    values = dict(line.split("=", 1) for line in credentials.stdout.splitlines() if "=" in line)
    if credentials.returncode or not values.get("password"):
        raise RuntimeError(f"Authenticate {OWNER} in Git Credential Manager first.")
    return values["password"]


def github(token, method, url, body=None, file=None, accepted=(200,)):
    if not url.startswith((API + "/", "https://uploads.github.com/")):
        raise RuntimeError("Unexpected GitHub API endpoint.")
    config = "header = " + json.dumps("Authorization: Bearer " + token) + "\n"
    args = ["curl.exe", "-4", "-sS", "--max-time", "180", "--config", "-", "-X", method,
            "-w", "\n%{http_code}", url]
    if method == "GET":
        args += ["--retry", "2"]
    if body is not None:
        config += 'header = "Content-Type: application/json"\ndata = ' + json.dumps(json.dumps(body)) + "\n"
    if file is not None:
        args += ["--header", "Content-Type: application/octet-stream", "--data-binary", "@" + str(file)]
    result = subprocess.run(args, input=config, capture_output=True, encoding="utf-8", errors="replace")
    response, _, status = result.stdout.rpartition("\n")
    if result.returncode or not status.isdecimal() or int(status) not in accepted:
        raise RuntimeError(f"GitHub {method} failed (HTTP {status}, curl {result.returncode}).")
    return int(status), json.loads(response) if response else None


def push_source(token, user, version):
    status, repo = github(token, "GET", PRIVATE, accepted=(200, 404))
    if status == 404:
        _, repo = github(token, "POST", API + "/user/repos", {
            "name": "SpanDock-source", "private": True, "description": "Private SpanDock source",
        }, accepted=(201,))
    if repo["private"] is not True or repo["owner"]["login"] != OWNER:
        raise RuntimeError("Source destination must be a private repository owned by the configured account.")

    top = git("rev-parse", "--show-toplevel", check=False)
    if top.returncode:
        git("init", "-b", "main")
    elif not Path(top.stdout.strip()).samefile(SOURCE):
        raise RuntimeError("The source folder is inside a different Git repository.")

    remote = git("remote", "get-url", "spandock-source", check=False)
    if remote.returncode:
        git("remote", "add", "spandock-source", repo["clone_url"])
    elif remote.stdout.strip() != repo["clone_url"]:
        raise RuntimeError("Unexpected Git remote URL for the private source repository.")

    git("add", "--", *SOURCE_PATHS)
    staged = git("diff", "--cached", "--name-only", "-z").stdout.split("\0")
    if any(name and not any(name == path or name.startswith(path + "/") for path in SOURCE_PATHS)
           for name in staged):
        raise RuntimeError("Unrelated staged files are present.")
    if git("diff", "--cached", "--quiet", check=False).returncode == 1:
        git("-c", f"user.name={OWNER}", "-c", f"user.email={user['id']}+{OWNER}@users.noreply.github.com",
            "commit", "-m", f"SpanDock {version}")
    pushed = git("push", "spandock-source", "HEAD:refs/heads/main", check=False)
    if pushed.returncode:
        raise RuntimeError("Git push failed. Check the credential and private repository history.")
    print(f"Private source pushed: {git('rev-parse', 'HEAD').stdout.strip()}", flush=True)


def publish_installer(token, installer, version, notes, linux_installer=None):
    _, repo = github(token, "GET", PUBLIC)
    if repo["private"] or repo["owner"]["login"] != OWNER:
        raise RuntimeError("Unexpected public distribution repository.")
    signature = installer.with_name(installer.name + ".sig")
    manifest = installer.parent / "latest.json"
    expected_url = f"https://github.com/{OWNER}/SpanDock/releases/download/v{version}/{installer.name}"
    manifest.write_text(json.dumps({
        "version": version,
        "platforms": {"windows-x86_64": {
            "url": expected_url, "signature": signature.read_text(encoding="utf-8").strip(),
        }},
    }, indent=2) + "\n", encoding="utf-8")
    _, releases = github(token, "GET", PUBLIC + "/releases?per_page=100")
    release = next((item for item in releases if item["tag_name"] == "v" + version), None)
    if release is None:
        _, release = github(token, "POST", PUBLIC + "/releases", {
            "tag_name": "v" + version, "name": "SpanDock " + version, "draft": True,
            "body": notes,
        }, accepted=(201,))
    existing = {asset["name"]: asset for asset in release["assets"]}
    files = (installer, signature, manifest)
    if linux_installer:
        files += (linux_installer,)
    for file in files:
        asset = existing.get(file.name)
        if not asset:
            upload = release["upload_url"].split("{", 1)[0]
            _, asset = github(token, "POST", upload + "?name=" + quote(file.name), file=file, accepted=(201,))
        digest = "sha256:" + hashlib.sha256(file.read_bytes()).hexdigest()
        if asset["state"] != "uploaded" or asset["size"] != file.stat().st_size or asset.get("digest") != digest:
            raise RuntimeError(f"Release asset verification failed: {file.name}")
    if release["draft"]:
        _, release = github(token, "PATCH", PUBLIC + "/releases/" + str(release["id"]),
                            {"draft": False, "make_latest": "true", "body": notes})
    print("Released: " + release["html_url"], flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("installer", type=Path)
    parser.add_argument("--linux-installer", type=Path)
    parser.add_argument("--notes-file", required=True, type=Path, help="Markdown release notes")
    arguments = parser.parse_args()
    notes = arguments.notes_file.read_text(encoding="utf-8-sig").strip()
    if not notes:
        parser.error("--notes-file must contain the release changes.")
    installer = arguments.installer.resolve(strict=True)
    name = re.fullmatch(r"SpanDock_(\d+\.\d+\.\d+)_x64-setup\.exe", installer.name)
    if not name or not installer.with_name(installer.name + ".sig").is_file():
        raise RuntimeError("The x64 installer and its update signature are both required.")
    version = name.group(1)
    linux_installer = None
    if arguments.linux_installer:
        linux_installer = arguments.linux_installer.resolve(strict=True)
        if not re.fullmatch(rf"spandock_{re.escape(version)}_amd64\.deb", linux_installer.name, re.IGNORECASE):
            raise RuntimeError("The Linux package must match the Windows release version and use amd64.")
        with linux_installer.open("rb") as archive:
            if archive.read(8) != b"!<arch>\n":
                raise RuntimeError("The Linux package is not a Debian archive.")
    config = json.loads((SOURCE / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    if config["version"] != version:
        raise RuntimeError("The installer version differs from the source version.")
    token = github_token()
    _, user = github(token, "GET", API + "/user")
    if user["login"] != OWNER:
        raise RuntimeError("Git Credential Manager returned a different account.")
    push_source(token, user, version)
    publish_installer(token, installer, version, notes, linux_installer)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from None
