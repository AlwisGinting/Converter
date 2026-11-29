import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#152735",
        muted: "#657780",
        teal: "#087f75",
        canvas: "#f4f7f6",
      },
      boxShadow: {
        card: "0 16px 48px rgba(21, 39, 53, 0.07)",
      },
    },
  },
  plugins: [],
};

export default config;
