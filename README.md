# Chess Studio

Make chess videos without filming real games.

1. **Prepare**: play the moves of both colours, choose which colour is yours, give the cool moves effects and choose where the video starts. You can also paste a PGN (a famous game) or a FEN (one position).
   Effects: !! Brilliant, ! Great, ?? Blunder (big word), 💀 Skull (picture goes dark red, skull slams in, deep boom), 🔍 Zoom (the camera dives onto the square), ⚡ Glitch (picture tears sideways, "GG"), 🌀 Spin (the picture does a full turn), 💢 Shockwave (white rings and a blur blast out of the square), 🔦 Spotlight (everything goes dark except the square, with a heartbeat), 🌓 Strobe (colours flip to negative 3 times), 🔥 Fire (flames rise up the screen), 💨 Anime lines (speed lines rush towards the piece) and ⏸ Freeze (the picture stops and goes grey: "WAIT...", with a record scratch).
   One move can have several: they play **one after the other**, in the order you clicked them (the chips show 1, 2, 3…), each one starting as the previous one fades. A zoom stays zoomed in while the effects after it play, then glides back out. The next move waits until the last effect is done.
2. **Play & record**: you play your colour (dots show where you can go), and the other colour answers by itself after a short "thinking" pause. A move that isn't in your plan goes back to its square.
3. **Record video**: no pop-up and no screen sharing. The page draws the video itself (1080 × 1920, with the move sounds) and saves it to Downloads 2–3 s after the last move. A "Download it again" button appears too. Keep the tab in front while recording: Chrome slows down hidden tabs.

The **Effects** card (step 2) adds effects to the whole video: phonk look (dark red, less colour), film grain, red flash on check, pieces exploding when taken, and a pulse to the beat (type your song's BPM; the pulse starts with the video, so put the song at the very start when you edit). "Try an effect" buttons show each one.
What you see on the record screen is exactly what goes into the video.

Add your funk / phonk music afterwards inside TikTok, Instagram or YouTube Shorts.
Use a made-up opponent name, not a real player's.

Run it: `npx serve . -l 5750` in this folder, then open http://localhost:5750
(the page needs a small web server; double-clicking index.html won't work).

Everything is saved in the browser (localStorage). Chess rules come from chess.js (BSD licence, `lib/`).
