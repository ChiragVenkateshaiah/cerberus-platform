"""Make demo/out/practice-card.md from demo/scenes.json: one row per scene, for the owner to print.

Usage: python3 demo/practice_card.py (stdlib only). The output is not committed; this generator is.
"""

from __future__ import annotations

from common import OUT, load_scenes


def cell(text: str) -> str:
    return text.replace("|", "/").replace("\n", " ")


def build() -> str:
    lines = [
        "# Practice card: Cerberus console",
        "",
        "Practise each row after you watch its scene. The model is a scripted fake, "
        "so the answers repeat.",
        "",
        "| Scene | Type or press | What it does | You should see |",
        "|---|---|---|---|",
    ]
    for scene in load_scenes()["scenes"]:
        practice = scene["steps"][-1]
        command = practice.get("command") or "(watch)"
        lines.append(
            f"| {cell(scene['id'])} ({scene['client']}) | `{cell(command)}` "
            f"| {cell(scene['title'])} | {cell(practice['check'])} |"
        )
    return "\n".join(lines) + "\n"


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "practice-card.md"
    path.write_text(build(), encoding="utf-8")
    print(f"practice card: {path}")


if __name__ == "__main__":
    main()
