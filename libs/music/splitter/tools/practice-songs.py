"""Makes practice songs for the splitter from the clips of note-hearing/tools/practice-music.mjs, whose instruments are apart:

    python practice-songs.py <folder of the clips> <folder of songs.json> [songs] [threads]

Real recordings alone teach the splitter little about music that a computer plays. Nine clips with a bass or drums make a song of three minutes; the
instruments get a place between left and right and a level of their own in each clip. Needs numpy and soxr.
"""
import json, os, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, soxr

CLIPS_IN_SONG, SECONDS, CLIP_RATE, RATE = 9, 20, 22050, 44100
BASS, DRUMS, OTHER = 1, 2, 3  # after the vocals, which these songs don't have


def write(job):
    number, clips, folder = job
    random = np.random.default_rng(number)
    song = np.zeros((CLIPS_IN_SONG, SECONDS * RATE, 8), np.float32)
    for at, (clip, instruments) in enumerate(clips):
        sounds = np.fromfile(clip.with_suffix(".pcm"), np.int16).reshape(len(instruments), -1)
        for it, sound in zip(instruments, sounds):
            part = {"bass": BASS, "drums": DRUMS}.get(it["role"], OTHER)
            side = random.uniform(-0.7, 0.7) if part == OTHER else random.uniform(-0.1, 0.1)
            gain = 0.25 * 10 ** (random.uniform(-10, 0) / 20) / 32768
            high = soxr.resample(sound.astype(np.float32), CLIP_RATE, RATE)[:SECONDS * RATE]
            for channel, share in ((0, 1 - side), (1, 1 + side)):
                song[at, :len(high), part * 2 + channel] += high * gain * np.sqrt(share)
    # All channels alike, so that the parts still add up to the song.
    song *= min(1, 0.99 / max(1e-9, float(np.abs(song).max())))
    name = f"computer-{number:04}"
    (np.rint(song * 32767)).astype(np.int16).tofile(folder / f"{name}.tmp")
    os.replace(folder / f"{name}.tmp", folder / f"{name}.pcm")
    return {"id": name, "family": name, "test": False}


if __name__ == "__main__":
    clips, folder = Path(sys.argv[1]), Path(sys.argv[2])
    wanted, threads = int(sys.argv[3]) if len(sys.argv) > 3 else 180, int(sys.argv[4]) if len(sys.argv) > 4 else 4
    found = []
    for file in sorted(clips.glob("*.json")):
        if len(found) == wanted * CLIPS_IN_SONG: break
        instruments = json.loads(file.read_text("utf-8"))
        if any(i["role"] in ("bass", "drums") for i in instruments) and file.with_suffix(".pcm").exists(): found.append((file, instruments))
    jobs = [(n, found[n * CLIPS_IN_SONG:(n + 1) * CLIPS_IN_SONG], folder) for n in range(len(found) // CLIPS_IN_SONG)]
    with ThreadPoolExecutor(threads) as pool: made = list(pool.map(write, jobs))
    index = folder / "songs.json"
    before = [e for e in json.loads(index.read_text("utf-8")) if not e["id"].startswith("computer-")] if index.exists() else []
    index.write_text(json.dumps(before + made, indent=1, ensure_ascii=False), "utf-8")
    print(f"{len(made)} songs made, {len(before) + len(made)} in all")
