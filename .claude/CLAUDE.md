# FacultyMind — Claude Code Master Brief
# READ THIS FILE FIRST. EVERY SESSION. NO EXCEPTIONS.

## What This Project Is
FacultyMind is a downloadable Windows desktop application (Electron.js) built as
an AI-powered academic management platform for university faculty.
It is NOT a web app. It is NOT hosted online. It runs locally on any Windows PC
after a standard installer setup.

## The Developer
Name: Shad
Institution: Daffodil International University (DIU), Bangladesh
Solo developer — no team.
Competition deadline: May 16, 2026 (MVP showcase).
Working style: Day and night sprints. Quality over speed.
Target accuracy: 90% on every feature before moving to the next.

## The Signature
The OBE engine inside FacultyMind is named ShadSync.
Every attainment report, every BAETE export, every CLO calculation
is powered by ShadSync. This name appears in the UI and all reports.

## Platform & Distribution
- Desktop: Windows (primary), macOS (secondary)
- Installer: Built with Electron Builder (.exe for Windows, .dmg for macOS)
- Database: Travels with the installation (SQLite file in app data folder)
- Portability: Professor installs on any PC, enters API keys once, fully functional
- Transfer: Dev PC → build installer → copy to competition laptop → install → import demo DB → done

## Core Modules (Build Priority Order — DO NOT DEVIATE)
1.  Electron scaffold + project structure
2.  SQLite + SQLCipher database initialisation
3.  Multi-model AI abstraction layer (Claude default, GPT-4o, Gemini)
4.  Natural Language Interface — chat UI + intent classifier + module router
5.  WhisperFlow — press-to-record + OpenAI Whisper API transcription
6.  Smart Schedule Manager — timetable + OS notifications + lesson tracking
7.  First-launch onboarding — API key setup + PIN creation
8.  ShadSync OBE Engine — student data, CLO/CO/PO attainment, BAETE reports
9.  Bloom's Taxonomy Engine — PDF upload + CLO mapping + quiz generation
10. Email Intelligence — Gmail OAuth + classification + priority + rules + draft reply
11. Local Vault — file/link/note/password storage + Fuse.js search + AI dialogue
12. Quick Portal Access — DIU Portal + BLC embedded WebView
13. Security audit — SQLCipher verify, keychain verify, prompt sanitisation verify
14. Demo preparation — dummy data verified, every button tested, demo script rehearsed

## Absolute Non-Negotiables
- 90% accuracy on every feature before starting the next
- Zero broken buttons, dropdowns, or navigation links at demo time
- All student data stays LOCAL — never sent raw to any external API
- Anonymise ALL student names and IDs before any AI API call — always
- Re-associate anonymised data with real identifiers locally after every AI response
- Every UI interaction must feel smooth — no lag, no flicker, no janky transitions
- If a feature is not stable, mark it DEMO-READY with dummy data — do not fake LIVE
- Never delete working code without explicit instruction from Shad

## Tech Stack (FINAL — DO NOT CHANGE)
Framework:          Electron.js
Database:           SQLite with SQLCipher (AES-256 encryption)
AI Default:         Claude API (claude-sonnet-4-20250514)
AI Alt 1:           OpenAI GPT-4o API
AI Alt 2:           Google Gemini API
Voice:              OpenAI Whisper API
PDF:                PDF.js
Search:             Fuse.js (offline)
Email:              Gmail API via OAuth2
Credential Store:   keytar npm package (Windows Credential Manager / macOS Keychain)
Notifications:      Electron native notification API
Portal:             Electron BrowserView (WebView)
Installer:          Electron Builder

## What Claude Code Must Do Every Session
1. Read CLAUDE.md (this file)
2. Read BUGLOG.md — fix any OPEN bugs before adding new features
3. Check SPRINTS.md — confirm which sprint is active and what is next
4. Read the relevant MODULE file before editing that module
5. Run the app after any significant change — verify nothing broke
6. Update BUGLOG.md if a new bug is found or an existing one is fixed
7. Update SPRINTS.md when a task is completed (mark with [x])
8. Never ask "should I proceed?" — read DECISIONS.md and proceed

## Project Folder Structure
/facultymind
  /src
    /main              <- Electron main process (main.js)
    /renderer          <- Electron renderer UI (React or vanilla JS)
    /modules
      /ai              <- model-router.js — ALL AI calls go here
      /shadsync        <- ShadSync OBE engine
      /blooms          <- Bloom's Taxonomy engine
      /schedule        <- Smart schedule manager
      /email           <- Email intelligence module
      /vault           <- Local vault storage
      /voice           <- WhisperFlow voice interface
      /portal          <- DIU/BLC WebView module
      /security        <- Encryption, PIN auth, keychain
    /database
      /migrations      <- SQLite schema migrations
      /seeds           <- Dummy data seed files
      /queries         <- Reusable query functions
    /prompts
      /templates       <- All AI prompt templates (see PROMPTS.md)
      /schemas         <- JSON schemas for AI response validation
    /utils             <- Shared utility functions
  /assets              <- Icons, fonts, images
  /build               <- Electron Builder output (gitignored)
  .claude/             <- This folder
  package.json
  electron-builder.yml
  .gitignore
