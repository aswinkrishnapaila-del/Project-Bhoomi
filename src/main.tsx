import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/transitions.css";
import "@/styles/globals.css";
import { DirectionProvider } from "@/components/foundations/direction/direction";
import App from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DirectionProvider locale="en-US">
      <App />
    </DirectionProvider>
  </StrictMode>,
);
