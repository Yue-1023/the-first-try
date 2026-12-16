# 背景音乐

内置三首音乐盒循环曲，由 `scripts/gen-music.py` 用纯 numpy 合成（无版权顾虑），已放在本目录：

- `silent-night.wav` — Silent Night · 平安夜
- `jingle-bells.wav` — Jingle Bells · 铃儿响叮当
- `snowy-night-lullaby.wav` — Snowy Night Lullaby · 雪夜摇篮曲（原创）

页面左下角 `♪ MUSIC` 按钮点开曲目列表，点曲目即播放，再点当前曲目可暂停；切后台自动停。音量默认 0.3，在 `src/App.tsx` 的 `MUSIC_VOLUME` 调整。

《Last Christmas》等受版权保护的歌曲不内置；如需播放，把音频命名为 `last-christmas.mp3` 放进本目录（构建时原样拷进 `dist/audio/`），菜单里的「Last Christmas（自备音源）」项即可播放。

想换曲/加曲：编辑 `src/App.tsx` 里的 `MUSIC_TRACKS`。要改内置旋律：改 `scripts/gen-music.py` 里的音符序列后重新运行（输出到脚本同级的 `music-out/`，再拷到本目录）。
