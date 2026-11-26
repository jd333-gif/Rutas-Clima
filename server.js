
require("dotenv").config();

const express = require("express");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

app.use(express.json({ limit: "100kb" }));
app.use(express.static(__dirname));

function validTrip(body) {
  return body &&
    typeof body.title === "string" &&
    body.title.trim().length > 0 &&
    body.origin &&
    typeof body.origin.name === "string" &&
    body.destination &&
    typeof body.destination.name === "string" &&
    Number.isFinite(Number(body.distance)) &&
    Number.isFinite(Number(body.duration));
}

function formatTrip(trip) {
  return {
    id: trip.id,
    title: trip.title,
    origin: trip.origin,
    destination: trip.destination,
    distance: Number(trip.distance),
    duration: Number(trip.duration),
    distanceLabel: trip.distance_label || "",
    durationLabel: trip.duration_label || "",
    transport: trip.transport || "car",
    transportLabel: trip.transport_label || "",
    notes: trip.notes || "",
    createdAt: trip.created_at,
    updatedAt: trip.updated_at
  };
}

// GET: consultar recorridos
app.get("/api/trips", async (_req, res) => {
  const { data, error } = await supabase
    .from("trips")
    .select("*")
    .order("updated_at", { ascending: false });

  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }

  res.json(data.map(formatTrip));
});

// POST: crear recorrido
app.post("/api/trips", async (req, res) => {
  if (!validTrip(req.body)) {
    return res.status(400).json({
      error: "Faltan datos válidos del recorrido."
    });
  }

  const now = new Date().toISOString();

  const trip = {
    title: req.body.title.trim().slice(0, 100),
    origin: req.body.origin,
    destination: req.body.destination,
    distance: Number(req.body.distance),
    duration: Number(req.body.duration),
    distance_label: String(req.body.distanceLabel || ""),
    duration_label: String(req.body.durationLabel || ""),
    transport: String(req.body.transport || "car"),
    transport_label: String(req.body.transportLabel || ""),
    notes: String(req.body.notes || "").slice(0, 1000),
    created_at: now,
    updated_at: now
  };

  const { data, error } = await supabase
    .from("trips")
    .insert(trip)
    .select()
    .single();

  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }

  res.status(201).json(formatTrip(data));
});

// PUT: actualizar recorrido
app.put("/api/trips/:id", async (req, res) => {
  const updates = {};

  if (req.body.title !== undefined) {
    if (typeof req.body.title !== "string" ||
        !req.body.title.trim()) {
      return res.status(400).json({
        error: "El nombre no puede estar vacío."
      });
    }

    updates.title = req.body.title.trim().slice(0, 100);
  }

  if (req.body.notes !== undefined) {
    updates.notes = String(req.body.notes).slice(0, 1000);
  }

  updates.updated_at = new Date().toISOString();

  const { data, error } = await supabase
    .from("trips")
    .update(updates)
    .eq("id", req.params.id)
    .select()
    .maybeSingle();

  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }

  if (!data) {
    return res.status(404).json({
      error: "No se encontró ese recorrido."
    });
  }

  res.json(formatTrip(data));
});

// DELETE: eliminar recorrido
app.delete("/api/trips/:id", async (req, res) => {
  const { data, error } = await supabase
    .from("trips")
    .delete()
    .eq("id", req.params.id)
    .select("id")
    .maybeSingle();

  if (error) {
    console.error(error);
    return res.status(500).json({ error: error.message });
  }

  if (!data) {
    return res.status(404).json({
      error: "No se encontró ese recorrido."
    });
  }

  res.json({
    message: "Recorrido eliminado.",
    id: data.id
  });
});

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "Mas alla del destino API",
    database: "Supabase"
  });
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({
    error: "Error interno del servidor."
  });
});

app.listen(PORT, () => {
  console.log(`Servidor disponible en puerto ${PORT}`);
});
