# Polyhose CNC Unit IV

    ## Framework

    The framework & variation to be used:
    - **Framework**: react
    - **Variant**: vite
    - **Creation Method**: template

    ## Project Structure

    ```
    Polyhose CNC Unit IV/
    ├── README.md                 # This file
    ├── frontend/                 # Application code
    ```

    **AI Studio Manager**
    *This project was created using AI Studio Manager - making development easier and faster.*
    

## Run the app

Live OEE (Availability, Performance, Quality), machine status, a 3D digital twin and customizable reports for the CT and SH CNC machines, from real IOsense data. Read-only toward IOsense.

```bash
cd frontend
cp .env.example .env     # fill IOSENSE_USERNAME / IOSENSE_PASSWORD (never commit .env)
npm install
npm run dev              # http://127.0.0.1:5173
npm test                 # OEE engine unit tests
npm run test:e2e         # Playwright against the running app + real data
```

See [iosense.md](iosense.md) for the APIs, sensor map and OEE definitions.
