const express = require("express");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "trips.json");

app.use(express.json({ limit: "100kb" }));
app.use(express.static(__dirname));

async function readTrips() {
  try {
    const content = await fs.readFile(DB_FILE, "utf8");
    const data = JSON.parse(content);
    return Array.isArray(data) ? data : [];
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function writeTrips(trips) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempFile = `${DB_FILE}.tmp`;
  await fs.writeFile(tempFile, JSON.stringify(trips, null, 2), "utf8");
  await fs.rename(tempFile, DB_FILE);
}

function validTrip(body) {
  return body && typeof body.title === "string" && body.title.trim().length > 0
    && body.origin && typeof body.origin.name === "string"
    && body.destination && typeof body.destination.name === "string"
    && Number.isFinite(Number(body.distance)) && Number.isFinite(Number(body.duration));
}

// GET: devuelve todos los recorridos guardados.
app.get("/api/trips", async (_req, res, next) => {
  try {
    const trips = await readTrips();
    trips.sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
    res.json(trips);
  } catch (error) { next(error); }
});

// POST: crea un recorrido nuevo.
app.post("/api/trips", async (req, res, next) => {
  try {
    if (!validTrip(req.body)) return res.status(400).json({ error: "Faltan datos válidos del recorrido." });
    const trips = await readTrips();
    const now = new Date().toISOString();
    const trip = {
      id: crypto.randomUUID(),
      title: req.body.title.trim().slice(0, 100),
      origin: req.body.origin,
      destination: req.body.destination,
      distance: Number(req.body.distance),
      duration: Number(req.body.duration),
      distanceLabel: String(req.body.distanceLabel || ""),
      durationLabel: String(req.body.durationLabel || ""),
      transport: String(req.body.transport || "car"),
      transportLabel: String(req.body.transportLabel || ""),
      notes: String(req.body.notes || "").slice(0, 1000),
      createdAt: now,
      updatedAt: now
    };
    trips.push(trip);
    await writeTrips(trips);
    res.status(201).json(trip);
  } catch (error) { next(error); }
});

// PUT: actualiza el nombre y las notas de un recorrido existente.
app.put("/api/trips/:id", async (req, res, next) => {
  try {
    const trips = await readTrips();
    const index = trips.findIndex(trip => trip.id === req.params.id);
    if (index === -1) return res.status(404).json({ error: "No se encontró ese recorrido." });
    if (req.body.title !== undefined) {
      if (typeof req.body.title !== "string" || !req.body.title.trim()) return res.status(400).json({ error: "El nombre no puede estar vacío." });
      trips[index].title = req.body.title.trim().slice(0, 100);
    }
    if (req.body.notes !== undefined) trips[index].notes = String(req.body.notes).slice(0, 1000);
    trips[index].updatedAt = new Date().toISOString();
    await writeTrips(trips);
    res.json(trips[index]);
  } catch (error) { next(error); }
});

// DELETE: elimina un recorrido por su identificador.
app.delete("/api/trips/:id", async (req, res, next) => {
  try {
    const trips = await readTrips();
    const index = trips.findIndex(trip => trip.id === req.params.id);
    if (index === -1) return res.status(404).json({ error: "No se encontró ese recorrido." });
    const [deleted] = trips.splice(index, 1);
    await writeTrips(trips);
    res.json({ message: "Recorrido eliminado.", id: deleted.id });
  } catch (error) { next(error); }
});

app.get("/api/health", (_req, res) => res.json({ status: "ok", service: "Mas alla del destino API" }));

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: "Error interno del servidor." });
});

app.listen(PORT, () => console.log(`Más allá del destino disponible en http://localhost:${PORT}`));
