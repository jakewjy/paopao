import { createRoot } from "react-dom/client";
import { MINI_GAMES } from "../shared/miniapps.ts";
import { MiniGameCover } from "../app/src/components/miniapps/MiniGameArt.tsx";
import "../app/src/components/miniapps/covers/covers.css";

function App() {
  return (
    <div className="grid">
      {MINI_GAMES.map((game) => (
        <figure key={game.id} className="cell" data-id={game.id}>
          <MiniGameCover game={game} />
          <figcaption>
            <b>{game.name}</b>
            <small>{game.en}</small>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
