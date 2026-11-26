# Más allá del destino 🌎

Planificador de rutas que combina búsqueda de lugares, cálculo de trayectos y consulta del clima. Incluye una biblioteca personal de recorridos guardados.

## Funciones

- Búsqueda y autocompletado de origen y destino con Photon / OpenStreetMap.
- Cálculo de rutas alternativas con OSRM.
- Consulta del clima con Open-Meteo.
- Mapa interactivo con Leaflet.
- Sección **Mis viajes** para guardar, consultar, editar y eliminar recorridos.

## Tecnologías

- Frontend: HTML, CSS y JavaScript.
- Backend: Node.js y Express.
- API REST propia: GET, POST, PUT y DELETE.
- Persistencia: archivo JSON local (`data/trips.json`).
- Servicios externos: OSRM, Photon / OpenStreetMap y Open-Meteo.

## Requisitos

- Node.js 18 o superior.
- npm.
- Conexión a internet para consultar los servicios externos de mapas, rutas y clima.

## Instalación y ejecución

1. Descarga o clona el repositorio.
2. Abre una terminal en la carpeta del proyecto.
3. Instala las dependencias:

   ```bash
   npm install
   ```

4. Inicia el servidor:

   ```bash
   npm start
   ```

5. Abre `http://localhost:3000` en el navegador. **No abras `index.html` directamente**: el frontend necesita el backend para la sección Mis viajes.

## Endpoints REST

| Método | Endpoint | Descripción |
|---|---|---|
| GET | `/api/trips` | Lista los recorridos guardados. |
| POST | `/api/trips` | Guarda un recorrido nuevo. |
| PUT | `/api/trips/:id` | Actualiza el nombre y las notas de un recorrido. |
| DELETE | `/api/trips/:id` | Elimina un recorrido. |
| GET | `/api/health` | Comprueba que el servidor está activo. |

### Ejemplos para probar la API

Consultar recorridos:

```bash
curl http://localhost:3000/api/trips
```

Crear un recorrido (POST):

```bash
curl -X POST http://localhost:3000/api/trips \
  -H "Content-Type: application/json" \
  -d '{"title":"Toluca → CDMX","origin":{"name":"Toluca","lat":19.29,"lon":-99.65},"destination":{"name":"Ciudad de México","lat":19.43,"lon":-99.13},"distance":65000,"duration":3600,"distanceLabel":"65 km","durationLabel":"1 h","transport":"car","transportLabel":"en auto"}'
```

Para PUT y DELETE, utiliza el `id` que devuelve el POST:

```bash
curl -X PUT http://localhost:3000/api/trips/ID \
  -H "Content-Type: application/json" \
  -d '{"title":"Viaje actualizado","notes":"Revisar el clima antes de salir"}'

# Eliminar
curl -X DELETE http://localhost:3000/api/trips/ID
```

## Almacenamiento

Los recorridos se guardan en `data/trips.json`. El archivo se crea automáticamente al guardar el primer viaje. Está excluido de Git mediante `.gitignore` para no publicar datos personales o recorridos del usuario.

## Estructura

```text
mas-alla-del-destino/
├── index.html
├── style.css
├── app.js
├── server.js
├── package.json
├── README.md
├── .gitignore
└── data/
    └── trips.json
```

## Créditos

- OSRM: cálculo de rutas.
- Photon / OpenStreetMap: búsqueda de lugares.
- Open-Meteo: información meteorológica.
- Leaflet: mapas interactivos.
