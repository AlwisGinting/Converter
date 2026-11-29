# NusaDoc Exam Converter

Next.js App Router application that extracts exam questions and LaTeX formulas from PDFs, builds a standardized DOCX, and saves selected outputs to Google Drive. Conversion history is stored in Supabase.

## Setup

Use Node.js 22 or newer.

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local` and fill in the Gemini API key, Supabase credentials, and Google service account details.
3. Run `npm run templates` once to generate the four starter files in `templates/`.
4. Run `supabase/schema.sql` in the Supabase SQL editor.
5. Start the app using `npm run dev`.

The Google service account must have access to the configured Drive folder. Set `GOOGLE_PRIVATE_KEY` with escaped newlines (`\n`) when storing it in an environment variable.

## Build

Run `npm run build` to create the production build. The four generated starter templates are in `templates/`; regenerate them with `npm run templates` if needed.
