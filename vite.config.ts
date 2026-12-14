import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "leaflet-vendor",
              test: /node_modules[\\/](leaflet|react-leaflet|@react-leaflet)/,
            },
            {
              name: "react-aria-vendor",
              test: /node_modules[\\/](react-aria|@react-aria|react-stately|@react-stately|@internationalized)/,
            },
          ],
        },
      },
    },
  },
});
