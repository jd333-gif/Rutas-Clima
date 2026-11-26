/* FUNCIÓN AUXILIAR: obtiene un elemento HTML mediante su id. */
const $ = (id) => document.getElementById(id);

/* REFERENCIAS DEL HTML: guarda los controles que JavaScript utilizará. */
const searchBtn = $("searchBtn");
const originInput = $("originInput");
const destInput = $("destInput");
const locBtn = $("locBtn");
const loading = $("loading");
const resultArea = $("resultArea");
const modeSwitch = $("modeSwitch");

/* ESTADO GLOBAL: conserva mapa, transporte, rutas, resultado y control de búsquedas. */
let map = null;
let mode = "car";
let routeLayers = [];
let state = null;
let searchToken = 0;

/* ETIQUETAS: convierte los códigos de transporte en textos visibles. */
const MODE_LABEL = {
    car: "en auto",
    bike: "en bici",
    foot: "a pie"
};

/* PERFILES DE RUTEO: relaciona cada transporte con el perfil solicitado al servicio de rutas. */
const PROFILES = {
    car: "routed-car",
    bike: "routed-bike",
    foot: "routed-foot"
};

/* ABREVIATURAS: reconoce nombres cortos habituales de algunas ciudades y regiones. */
const ALIASES = {
    cdmx: "Ciudad de México",
    df: "Ciudad de México",
    edomex: "Estado de México",
    gdl: "Guadalajara",
    mty: "Monterrey"
};

// UTILIDADES

/* SEGURIDAD: escapa caracteres especiales antes de insertar texto externo en HTML. */
const escapeHTML = (str) =>
    String(str).replace(/[&<>"']/g, (c) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[c]));

/* PAUSA ASÍNCRONA: espera el número de milisegundos indicado. */
const sleep = (ms) =>
    new Promise(resolve => setTimeout(resolve, ms));

/* CONSULTA HTTP: obtiene datos JSON, controla errores y limita el tiempo de espera. */
async function fetchJSON(url, ms = 9000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);

    try {
        const response = await fetch(url, {
            signal: controller.signal
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        return await response.json();

    } catch (error) {
        if (error.name === "AbortError") {
            throw new Error("tiempo agotado");
        }

        if (error.message === "Failed to fetch") {
            throw new Error(
                "sin conexión o bloqueado por la red/navegador"
            );
        }

        throw error;

    } finally {
        clearTimeout(timer);
    }
}

/* FORMATO DE DISTANCIA: convierte metros a metros o kilómetros legibles. */
function fmtDist(meters) {
    return meters < 1000
        ? `${Math.round(meters)} m`
        : `${(meters / 1000).toFixed(1)} km`;
}

/* FORMATO DE TIEMPO: convierte segundos en minutos u horas y minutos. */
function fmtTime(seconds) {
    const minutes = Math.round(seconds / 60);

    if (minutes < 60) return `${minutes} min`;

    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;

    return remainder
        ? `${hours} h ${remainder} min`
        : `${hours} h`;
}

// LIMPIEZA DEL MAPA

/* LIMPIEZA DEL MAPA: retira de forma segura la instancia anterior de Leaflet. */
function destroyMap() {
    const oldMap = map;

    // Invalidar referencias antes de retirar el mapa
    map = null;
    routeLayers = [];

    if (!oldMap) return;

    let container = null;

    try {
        container = oldMap.getContainer();
    } catch (error) {
        console.warn(error);
    }

    try {
        oldMap.off();
        oldMap.remove();

    } catch (error) {
        console.warn(
            "Leaflet no pudo retirar el mapa normalmente:",
            error
        );

        if (container) {
            try {
                container.replaceChildren();
                container.classList.remove("leaflet-container");
                container.removeAttribute("tabindex");

                if (container._leaflet_id) {
                    delete container._leaflet_id;
                }

            } catch (cleanupError) {
                console.warn(cleanupError);
            }
        }
    }
}

/* MENSAJES: limpia el mapa y presenta información o errores en el área de resultados. */
function showMessage(icon, title, message) {
    destroyMap();

    resultArea.innerHTML = `
        <div class="result-card">
            <div class="empty-state">
                <div class="empty-icon">${icon}</div>
                <h2>${escapeHTML(title)}</h2>
                <p>${message}</p>
            </div>
        </div>`;
}

// MODO DE TRANSPORTE
// Escucha los clics del selector y actualiza la opción activa.

modeSwitch.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-mode]");

    if (!button) return;

    mode = button.dataset.mode;

    modeSwitch.querySelectorAll("button").forEach((item) => {
        item.classList.toggle("active", item === button);
    });
});

// UBICACIÓN ACTUAL
// Solicita permiso al navegador y guarda latitud y longitud en el campo de origen.

locBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
        showMessage(
            "📍",
            "Ubicación no disponible",
            "Tu navegador no permite obtener la ubicación."
        );
        return;
    }

    locBtn.disabled = true;

    navigator.geolocation.getCurrentPosition(
        (position) => {
            originInput.value = "Mi ubicación actual";

            originInput.dataset.lat =
                position.coords.latitude;

            originInput.dataset.lon =
                position.coords.longitude;

            locBtn.disabled = false;
        },

        () => {
            locBtn.disabled = false;

            showMessage(
                "📍",
                "No se pudo obtener tu ubicación",
                "Permite el acceso a la ubicación o escribe el origen manualmente."
            );
        },

        {
            enableHighAccuracy: true,
            timeout: 10000
        }
    );
});

// AUTOCOMPLETADO DE LUGARES (desde la tercera letra)
// WeakMap conserva temporizadores e identificadores de consulta asociados a cada campo.
const suggestionTimers = new WeakMap();
const suggestionRequests = new WeakMap();

/* OCULTAR SUGERENCIAS: vacía el menú de sugerencias del campo indicado. */
function hideSuggestions(input) {
    const box = $(input.id === "originInput" ? "originSuggestions" : "destSuggestions");
    if (box) box.replaceChildren();
}

/* NORMALIZAR LUGAR: extrae nombre, detalles y coordenadas de un resultado geográfico. */
function placeFromPhoton(feature) {
    const p = feature.properties || {};
    const short = p.name || p.city || p.locality || "Lugar sin nombre";
    const detail = [p.city, p.state, p.country]
        .filter((value, index, arr) => value && arr.indexOf(value) === index && value !== short)
        .join(", ");
    const coords = feature.geometry.coordinates;
    return {
        lat: Number(coords[1]),
        lon: Number(coords[0]),
        name: [short, detail].filter(Boolean).join(", "),
        short,
        detail
    };
}

/* SELECCIONAR LUGAR: coloca el lugar elegido y sus coordenadas en el campo correspondiente. */
function selectSuggestion(input, place) {
    input.value = place.name;
    input.dataset.lat = String(place.lat);
    input.dataset.lon = String(place.lon);
    input.dataset.short = place.short;
    input.dataset.placeName = place.name;
    hideSuggestions(input);
}

/* BUSCAR LUGARES: consulta Photon y utiliza Open-Meteo como alternativa. */
async function searchPlaces(query) {
    // Primera fuente: Photon / OpenStreetMap
    try {
        const photon = await fetchJSON(
            `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8&lang=es`,
            10000
        );

        const features = (photon.features || []).filter(feature => {
            const coords = feature.geometry && feature.geometry.coordinates;
            return coords && Number.isFinite(Number(coords[0])) && Number.isFinite(Number(coords[1]));
        });

        if (features.length) return features;
    } catch (error) {
        console.warn('Photon no respondió; se probará el servicio alternativo:', error);
    }

    // Respaldo: Open-Meteo Geocoding, para que el buscador no dependa de un solo servicio
    const fallback = await fetchJSON(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=8&language=es&format=json`,
        10000
    );

    return (fallback.results || []).map(place => ({
        type: 'Feature',
        properties: {
            name: place.name,
            city: place.name,
            state: place.admin1 || '',
            country: place.country || ''
        },
        geometry: {
            type: 'Point',
            coordinates: [place.longitude, place.latitude]
        }
    }));
}

/* CARGAR SUGERENCIAS: busca lugares, descarta respuestas antiguas y construye la lista desplegable. */
async function loadSuggestions(input) {
    const query = input.value.trim();
    const box = $(input.id === 'originInput' ? 'originSuggestions' : 'destSuggestions');
    const requestId = (suggestionRequests.get(input) || 0) + 1;
    suggestionRequests.set(input, requestId);

    if (!box || query.length < 3) {
        hideSuggestions(input);
        return;
    }

    box.innerHTML = '<div class="suggestion-status">Buscando lugares...</div>';

    try {
        const features = await searchPlaces(query);

        // Ignorar respuestas antiguas si el usuario siguió escribiendo
        if (suggestionRequests.get(input) !== requestId || input.value.trim() !== query) return;

        if (!features.length) {
            box.innerHTML = '<div class="suggestion-status">No se encontraron lugares. Prueba con otra escritura.</div>';
            return;
        }

        box.innerHTML = features.map((feature, index) => {
            const place = placeFromPhoton(feature);
            return `<button type="button" class="suggestion-item" role="option" data-index="${index}">
                <strong class="suggestion-title">📍 ${escapeHTML(place.short)}</strong>
                <small class="suggestion-detail">${escapeHTML(place.detail || place.name)}</small>
            </button>`;
        }).join('');

        box.querySelectorAll('.suggestion-item').forEach((button, index) => {
            button.addEventListener('click', () => {
                selectSuggestion(input, placeFromPhoton(features[index]));
            });
        });
    } catch (error) {
        if (suggestionRequests.get(input) !== requestId) return;
        console.error('No se pudieron consultar las sugerencias:', error);
        box.innerHTML = '<div class="suggestion-status">No se pudo conectar con los servicios de lugares. Revisa tu conexión a Internet.</div>';
    }
}

[originInput, destInput].forEach(input => {
    input.addEventListener("input", () => {
        delete input.dataset.lat;
        delete input.dataset.lon;
        delete input.dataset.short;
        delete input.dataset.placeName;

        clearTimeout(suggestionTimers.get(input));
        if (input.value.trim().length < 3) {
            hideSuggestions(input);
            return;
        }
        suggestionTimers.set(input, setTimeout(() => loadSuggestions(input), 300));
    });

    input.addEventListener("focus", () => {
        if (input.value.trim().length >= 3 && !input.dataset.lat) {
            clearTimeout(suggestionTimers.get(input));
            suggestionTimers.set(input, setTimeout(() => loadSuggestions(input), 150));
        }
    });
});

document.addEventListener("click", event => {
    [originInput, destInput].forEach(input => {
        const box = $(input.id === "originInput" ? "originSuggestions" : "destSuggestions");
        if (!input.parentElement.contains(event.target)) box.replaceChildren();
    });
});

// GEOCODIFICACIÓN
// Convierte nombres de lugares escritos por el usuario en coordenadas geográficas.

/* GEOCODIFICACIÓN NOMINATIM: convierte el texto de búsqueda en coordenadas con OpenStreetMap. */
async function geoNominatim(query) {
    const data = await fetchJSON(
        `https://nominatim.openstreetmap.org/search?format=json&accept-language=es&limit=1&q=${encodeURIComponent(query)}`
    );

    if (!data.length) return null;

    return {
        lat: Number(data[0].lat),
        lon: Number(data[0].lon),
        name: data[0].display_name,
        short: data[0].display_name.split(",")[0].trim()
    };
}

/* GEOCODIFICACIÓN PHOTON: obtiene coordenadas y nombre del lugar mediante Photon. */
async function geoPhoton(query) {
    const data = await fetchJSON(
        `https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(query)}`
    );

    if (!data.features || !data.features.length) {
        return null;
    }

    const feature = data.features[0];
    const properties = feature.properties || {};

    const short =
        properties.name || properties.city || query;

    const name = [
        properties.name,
        properties.city,
        properties.state,
        properties.country
    ].filter(Boolean).join(", ");

    return {
        lat: Number(feature.geometry.coordinates[1]),
        lon: Number(feature.geometry.coordinates[0]),
        name: name || short,
        short
    };
}

/* GEOCODIFICACIÓN OPEN-METEO: servicio alternativo para localizar lugares por nombre. */
async function geoOpenMeteo(query) {
    const data = await fetchJSON(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=es`
    );

    if (!data.results || !data.results.length) {
        return null;
    }

    const result = data.results[0];

    return {
        lat: Number(result.latitude),
        lon: Number(result.longitude),
        name: [
            result.name,
            result.admin1,
            result.country
        ].filter(Boolean).join(", "),
        short: result.name
    };
}

/* GEOCODIFICACIÓN GENERAL: intenta varios proveedores hasta localizar el lugar. */
async function geocode(rawQuery) {
    const cleanQuery = rawQuery.trim();

    const query =
        ALIASES[cleanQuery.toLowerCase()] || cleanQuery;

    const providers = [
        ["Nominatim", geoNominatim],
        ["Photon", geoPhoton],
        ["Open-Meteo", geoOpenMeteo]
    ];

    const failures = [];
    let providerResponded = false;

    for (const [name, provider] of providers) {
        try {
            const result = await provider(query);

            providerResponded = true;

            if (result) return result;

        } catch (error) {
            failures.push(`${name}: ${error.message}`);
            console.warn(name, error);
        }
    }

    if (!providerResponded) {
        const error = new Error(
            "ningún buscador de lugares respondió"
        );

        error.details = failures;

        throw error;
    }

    return null;
}

// RUTAS OSRM
// Solicita la geometría completa y alternativas para poder dibujarlas en el mapa.

/* RUTAS: solicita alternativas de recorrido y las ordena por duración estimada. */
async function getRoutes(transport, origin, destination) {
    const coordinates =
        `${origin.lon},${origin.lat};${destination.lon},${destination.lat}`;

    const params =
        "?overview=full&geometries=geojson&alternatives=true&steps=true";

    const urls = [
        `https://routing.openstreetmap.de/${PROFILES[transport]}/route/v1/driving/${coordinates}${params}`
    ];

    if (transport === "car") {
        urls.push(
            `https://router.project-osrm.org/route/v1/driving/${coordinates}${params}`
        );
    }

    const failures = [];

    for (const url of urls) {
        try {
            const data = await fetchJSON(url, 15000);

            if (
                data.code === "Ok" &&
                data.routes &&
                data.routes.length
            ) {
                return {
                    routes: data.routes.sort(
                        (a, b) => a.duration - b.duration
                    ),
                    fallos: failures
                };
            }

            failures.push(
                `${new URL(url).hostname}: ${data.code || "sin ruta"}`
            );

        } catch (error) {
            failures.push(
                `${new URL(url).hostname}: ${error.message}`
            );
        }
    }

    return {
        routes: null,
        fallos: failures
    };
}

// CLIMA OPEN-METEO
// Consulta el clima actual en las coordenadas del origen y del destino.

/* CLIMA: consulta las condiciones meteorológicas actuales para unas coordenadas. */
async function getWeather(lat, lon) {
    try {
        const url =
            `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
            "&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,is_day" +
            "&timezone=auto";

        const data = await fetchJSON(url);

        return data.current || null;

    } catch (error) {
        console.warn("No se pudo obtener el clima:", error);
        return null;
    }
}

/* DESCRIPCIÓN DEL CLIMA: traduce códigos meteorológicos a texto, icono y nivel. */
function describeWeather(code, isDay) {
    const day = isDay !== 0;

    const table = {
        0: ["Despejado", day ? "☀️" : "🌙", "ok"],
        1: ["Mayormente despejado", day ? "🌤️" : "🌙", "ok"],
        2: ["Parcialmente nublado", "⛅", "ok"],
        3: ["Nublado", "☁️", "ok"],
        45: ["Niebla", "🌫️", "warn"],
        48: ["Niebla con escarcha", "🌫️", "warn"],
        51: ["Llovizna ligera", "🌦️", "warn"],
        53: ["Llovizna", "🌦️", "warn"],
        55: ["Llovizna intensa", "🌧️", "warn"],
        56: ["Llovizna helada", "🌧️", "bad"],
        57: ["Llovizna helada intensa", "🌧️", "bad"],
        61: ["Lluvia ligera", "🌧️", "warn"],
        63: ["Lluvia moderada", "🌧️", "warn"],
        65: ["Lluvia fuerte", "🌧️", "bad"],
        66: ["Lluvia helada", "🌧️", "bad"],
        67: ["Lluvia helada fuerte", "🌧️", "bad"],
        71: ["Nevada ligera", "🌨️", "warn"],
        73: ["Nevada moderada", "🌨️", "bad"],
        75: ["Nevada fuerte", "❄️", "bad"],
        77: ["Granizo fino", "🌨️", "warn"],
        80: ["Chubascos ligeros", "🌦️", "warn"],
        81: ["Chubascos", "🌧️", "warn"],
        82: ["Chubascos violentos", "⛈️", "bad"],
        85: ["Chubascos de nieve", "🌨️", "warn"],
        86: ["Chubascos de nieve fuertes", "❄️", "bad"],
        95: ["Tormenta eléctrica", "⛈️", "bad"],
        96: ["Tormenta con granizo", "⛈️", "bad"],
        99: ["Tormenta con granizo fuerte", "⛈️", "bad"]
    };

    const [text, icon, level] =
        table[code] || [
            "Condición desconocida",
            "🌡️",
            "ok"
        ];

    return { text, icon, level };
}

// RECOMENDACIONES DEL CLIMA

/* CONSEJOS: evalúa clima, viento y temperatura para generar recomendaciones de viaje. */
function buildAdvice(originWeather, destinationWeather, transport) {
    const rank = {
        ok: 0,
        warn: 1,
        bad: 2
    };

    let level = "ok";
    const tips = [];

    const bump = (newLevel) => {
        if (rank[newLevel] > rank[level]) {
            level = newLevel;
        }
    };

    const check = (weather, place) => {
        if (!weather) return;

        const info = describeWeather(
            weather.weather_code,
            weather.is_day
        );

        bump(info.level);

        if (info.level === "bad") {
            tips.push(
                `${info.icon} ${info.text} en ${place}: lo mejor es esperar a que mejore.`
            );

        } else if (info.level === "warn") {
            tips.push(
                `${info.icon} ${info.text} en ${place}: ` +
                (transport === "car"
                    ? "maneja con precaución."
                    : "lleva impermeable o protección.")
            );
        }

        const wind = Math.round(weather.wind_speed_10m);

        if (wind >= 50) {
            bump("bad");
            tips.push(
                `💨 Viento muy fuerte (${wind} km/h) en ${place}.`
            );

        } else if (wind >= 30) {
            bump("warn");
            tips.push(
                `💨 Viento fuerte (${wind} km/h) en ${place}.`
            );
        }

        if (weather.temperature_2m >= 35) {
            bump("warn");
            tips.push(`🥵 Mucho calor en ${place}: lleva agua.`);

        } else if (weather.temperature_2m <= 3) {
            bump("warn");
            tips.push(`🥶 Hace frío en ${place}: abrígate.`);
        }
    };

    check(originWeather, "el origen");
    check(destinationWeather, "el destino");

    if (!originWeather && !destinationWeather) {
        bump("warn");
        tips.push(
            "No se pudo obtener el clima en este momento."
        );
    }

    if (!tips.length) {
        tips.push(
            "☀️ Condiciones favorables en el origen y el destino."
        );
    }

    const title = {
        ok: "✅ Buen clima para el viaje",
        warn: "⚠️ Viaja con precaución",
        bad: "🚫 Clima adverso"
    }[level];

    return { level, title, tips };
}

// INDICACIONES
// Interpreta las maniobras devueltas por el servicio de rutas y las redacta en español.

/* INDICACIONES: convierte maniobras del servicio de rutas en instrucciones en español. */
function stepText(step) {
    const maneuver = step.maneuver || {};
    const name = step.name ? ` por ${step.name}` : "";

    const modifier = {
        left: "a la izquierda",
        right: "a la derecha",
        "slight left": "ligeramente a la izquierda",
        "slight right": "ligeramente a la derecha",
        "sharp left": "cerrado a la izquierda",
        "sharp right": "cerrado a la derecha",
        straight: "recto",
        uturn: "en U"
    }[maneuver.modifier] || "";

    switch (maneuver.type) {
        case "depart":
            return `Comienza${name}`;

        case "arrive":
            return "Has llegado a tu destino";

        case "turn":
            return `Gira ${modifier}${name}`;

        case "continue":
        case "new name":
            return `Continúa ${modifier || "recto"}${name}`;

        case "merge":
            return `Incorpórate ${modifier}${name}`.replace("  ", " ");

        case "on ramp":
            return `Toma el acceso${name}`;

        case "off ramp":
            return `Toma la salida${name}`;

        case "fork":
            return `Mantente ${modifier}${name}`;

        case "end of road":
            return `Al final de la vía gira ${modifier}${name}`;

        case "roundabout":
        case "rotary":
        case "roundabout turn":
            return `En la glorieta toma la salida ${maneuver.exit || ""}${name}`.replace("  ", " ");

        default:
            return `Continúa${name}`;
    }
}

// DIAGNÓSTICO

/* DIAGNÓSTICO: comprueba la conexión con los servicios de lugares, clima y rutas. */
async function runDiagnostics() {
    const tests = [
        ["Nominatim", () =>
            fetchJSON(
                "https://nominatim.openstreetmap.org/search?format=json&limit=1&q=Toluca",
                8000
            )],

        ["Photon", () =>
            fetchJSON(
                "https://photon.komoot.io/api/?limit=1&q=Toluca",
                8000
            )],

        ["Open-Meteo geocoding", () =>
            fetchJSON(
                "https://geocoding-api.open-meteo.com/v1/search?name=Toluca&count=1",
                8000
            )],

        ["Open-Meteo clima", () =>
            fetchJSON(
                "https://api.open-meteo.com/v1/forecast?latitude=19.28&longitude=-99.65&current=temperature_2m",
                8000
            )],

        ["OSRM rutas", () =>
            fetchJSON(
                "https://router.project-osrm.org/route/v1/driving/-99.65,19.28;-99.60,19.30?overview=false",
                10000
            )]
    ];

    return Promise.all(
        tests.map(async ([name, test]) => {
            try {
                await test();

                return {
                    nombre: name,
                    ok: true,
                    msg: "funciona"
                };

            } catch (error) {
                return {
                    nombre: name,
                    ok: false,
                    msg: error.message
                };
            }
        })
    );
}

/* INFORME: construye el resumen visual de las pruebas de conexión. */
function diagnosticHTML(results) {
    const allFail = results.every(
        result => !result.ok
    );

    const list = results.map(result => `
        <li style="padding:6px 0;text-align:left;border-bottom:1px solid rgba(0,210,255,.2);">
            ${result.ok ? "✅" : "❌"}
            <strong>${escapeHTML(result.nombre)}</strong>
            <span style="color:#5e82a6">
                — ${escapeHTML(result.msg)}
            </span>
        </li>
    `).join("");

    const advice = allFail
        ? "Ningún servicio responde: revisa tu internet, VPN, antivirus o bloqueadores."
        : "Algunos servicios no responden. La aplicación necesita al menos un buscador y un servidor de rutas.";

    return `
        <ul style="list-style:none;max-width:560px;margin:16px auto 0;font-size:13px;">
            ${list}
        </ul>
        <p style="margin-top:14px;">${advice}</p>`;
}

// MAPA LEAFLET
// Leaflet crea el mapa interactivo, sus capas, marcadores y líneas de ruta.

/* MARCADOR: crea un icono personalizado de Leaflet para identificar puntos. */
function makePin(letter, className) {
    return L.divIcon({
        className: "",
        html: `
            <div class="pin-marker ${className}">
                <span>${letter}</span>
            </div>`,
        iconSize: [34, 34],
        iconAnchor: [17, 40]
    });
}

// SELECCIÓN DE RUTA CORREGIDA

/* SELECCIÓN DE RUTA: resalta la alternativa elegida y actualiza los datos del recorrido. */
function selectRoute(index) {
    if (
        !state ||
        !Array.isArray(state.routes) ||
        !state.routes[index] ||
        !map
    ) {
        return;
    }

    state.sel = index;

    const route = state.routes[index];
    const currentMap = map;

    routeLayers.forEach((line, lineIndex) => {
        if (
            !line ||
            map !== currentMap ||
            !currentMap.hasLayer(line)
        ) {
            return;
        }

        try {
            if (lineIndex === index) {
                line.setStyle({
                    color: "#0066ff",
                    weight: 7,
                    opacity: 0.95
                });

                // Protección contra el error parentNode
                if (
                    line._path &&
                    line._path.parentNode
                ) {
                    line.bringToFront();
                }

            } else {
                line.setStyle({
                    color: "#6b7a90",
                    weight: 5,
                    opacity: 0.7
                });
            }

        } catch (error) {
            console.warn(
                "No se pudo actualizar una ruta:",
                error
            );
        }
    });

    // Ajustar el mapa a la ruta seleccionada

    const selectedLayer = routeLayers[index];

    if (
        selectedLayer &&
        map === currentMap &&
        currentMap.hasLayer(selectedLayer)
    ) {
        try {
            const bounds = selectedLayer.getBounds();

            if (bounds.isValid()) {
                currentMap.fitBounds(bounds, {
                    padding: [40, 40]
                });
            }

        } catch (error) {
            console.warn(
                "Error ajustando el mapa:",
                error
            );
        }
    }

    // DISTANCIA Y TIEMPO

    const distanceElement = $("statDist");
    const timeElement = $("statTime");

    if (distanceElement) {
        distanceElement.textContent =
            fmtDist(route.distance);
    }

    if (timeElement) {
        timeElement.textContent =
            fmtTime(route.duration);
    }

    const summaryDistance = $("summaryDistance");
    const summaryTime = $("summaryTime");
    const summaryTransport = $("summaryTransport");

    if (summaryDistance) summaryDistance.textContent = fmtDist(route.distance);
    if (summaryTime) summaryTime.textContent = fmtTime(route.duration);
    if (summaryTransport) summaryTransport.textContent = MODE_LABEL[state.transport] || state.transport;

    // BOTÓN ACTIVO

    document.querySelectorAll(".route-chip").forEach(chip => {
        chip.classList.toggle(
            "active",
            Number(chip.dataset.i) === index
        );
    });

}

// DIBUJAR MAPA

/* DIBUJAR MAPA: crea el mapa Leaflet y representa capas, rutas y marcadores. */
function drawMap() {
    const mapElement = $("map");

    if (!mapElement) {
        throw new Error(
            "No se encontró el contenedor del mapa."
        );
    }

    if (typeof L === "undefined") {
        throw new Error(
            "Leaflet no está cargado. Revisa index.html."
        );
    }

    if (!state || !state.routes || !state.routes.length) {
        throw new Error(
            "No hay una ruta disponible para dibujar."
        );
    }

    if (map) {
        destroyMap();
    }

    if (mapElement._leaflet_id) {
        delete mapElement._leaflet_id;
    }

    mapElement.replaceChildren();

    const currentMap = L.map(mapElement, {
        zoomControl: true
    });

    map = currentMap;

    try {
        const streets = L.tileLayer(
            "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
            {
                attribution: "Tiles &copy; Esri",
                maxZoom: 19
            }
        );

        const satellite = L.tileLayer(
            "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            {
                attribution: "Tiles &copy; Esri",
                maxZoom: 19
            }
        );

        streets.addTo(currentMap);

        L.control.layers({
            "🗺️ Calles": streets,
            "🛰️ Satélite": satellite
        }, null, {
            position: "topright",
            collapsed: true
        }).addTo(currentMap);

        const { o, d, routes } = state;

        // CREAR TODAS LAS RUTAS

        routeLayers = routes.map(route => {
            const coordinates =
                route.geometry.coordinates.map(
                    ([longitude, latitude]) => [
                        latitude,
                        longitude
                    ]
                );

            const line = L.polyline(coordinates, {
                color: "#6b7a90",
                weight: 5,
                opacity: 0.7
            }).addTo(currentMap);

            return line;
        });

        // EVENTOS DE LAS RUTAS

        routeLayers.forEach((line, index) => {
            line.on("click", () => {
                if (map !== currentMap) return;

                selectRoute(index);
            });
        });

        // MARCADOR DE ORIGEN

        L.marker([o.lat, o.lon], {
            icon: makePin("A", "a")
        }).addTo(currentMap)
          .bindTooltip(escapeHTML(o.short));

        // MARCADOR DE DESTINO

        L.marker([d.lat, d.lon], {
            icon: makePin("B", "b")
        }).addTo(currentMap)
          .bindTooltip(escapeHTML(d.short));

        // SELECCIONAR RUTA CUANDO EL MAPA ESTÉ PREPARADO

        requestAnimationFrame(() => {
            if (
                map !== currentMap ||
                !currentMap.getContainer().isConnected
            ) {
                return;
            }

            currentMap.invalidateSize();

            selectRoute(0);
        });

    } catch (error) {
        if (map === currentMap) {
            destroyMap();
        }

        throw error;
    }
}

// TARJETAS DEL CLIMA

/* TARJETA METEOROLÓGICA: construye la tarjeta del clima de una ubicación. */
function wxCard(label, place, weather) {
    if (!weather) {
        return `
            <div class="wx-card">
                <span class="label">${label}</span>
                <h4>${escapeHTML(place.short)}</h4>
                <p class="wx-none">
                    Clima no disponible en este momento.
                </p>
            </div>`;
    }

    const info = describeWeather(
        weather.weather_code,
        weather.is_day
    );

    return `
        <div class="wx-card">
            <span class="label">${label}</span>

            <h4>${escapeHTML(place.short)}</h4>

            <div class="wx-main">
                <div class="wx-icon">${info.icon}</div>

                <div>
                    <div class="wx-temp">
                        ${Math.round(weather.temperature_2m)}
                        <small>°C</small>
                    </div>

                    <div class="wx-desc">${info.text}</div>
                </div>
            </div>

            <div class="wx-meta">

                <div class="data-box">
                    <span>SENSACIÓN</span>
                    <strong>
                        ${Math.round(weather.apparent_temperature)}°C
                    </strong>
                </div>

                <div class="data-box">
                    <span>HUMEDAD</span>
                    <strong>
                        ${weather.relative_humidity_2m}%
                    </strong>
                </div>

                <div class="data-box">
                    <span>VIENTO</span>
                    <strong>
                        ${Math.round(weather.wind_speed_10m)} km/h
                    </strong>
                </div>

                <div class="data-box">
                    <span>LLUVIA</span>
                    <strong>${weather.precipitation} mm</strong>
                </div>

            </div>
        </div>`;
}

// MOSTRAR RESULTADOS

/* RESULTADOS: genera la interfaz con el mapa, las alternativas y la información del viaje. */
function renderResult() {
    const {
        o,
        d,
        routes,
        wo,
        wd,
        transport
    } = state;

    const advice = buildAdvice(wo, wd, transport);

    destroyMap();

    resultArea.innerHTML = `
        <div class="location-content">

            <aside class="location-info">

                <div class="location-heading">
                    <div class="pin">🧭</div>

                    <div>
                        <span class="label">Ruta calculada</span>

                        <h2>
                            ${escapeHTML(o.short)}
                            →
                            ${escapeHTML(d.short)}
                        </h2>
                    </div>
                </div>

                <div class="coordinates">

                    <div class="data-box">
                        <span>DISTANCIA</span>
                        <strong id="statDist">—</strong>
                    </div>

                    <div class="data-box">
                        <span>TIEMPO</span>
                        <strong id="statTime">—</strong>
                    </div>

                </div>

                <div class="route-options" id="routeOptions">

                    ${routes.map((route, index) => `
                        <button
                            class="route-chip${index === 0 ? " active" : ""}"
                            data-i="${index}"
                        >
                            <b>
                                ${index === 0
                                    ? "⭐ Mejor ruta"
                                    : "Alternativa " + index}
                            </b>

                            <span>
                                ${fmtTime(route.duration)}
                                ·
                                ${fmtDist(route.distance)}
                            </span>
                        </button>
                    `).join("")}

                </div>

            </aside>

            <section class="map-section">

                <div class="map-header">
                    <div>
                        <span class="map-label">
                            Mapa interactivo
                        </span>

                        <h3>Ruta ${MODE_LABEL[transport]}</h3>
                    </div>

                    <div class="map-status">EN VIVO</div>
                </div>

                <div id="map"></div>

            </section>

            <section class="weather-panel">

                <div class="section-title-row">
                    <div>
                        <span class="label">Condiciones del recorrido</span>
                        <h3>Clima en origen y destino</h3>
                    </div>
                    <span class="weather-live">● ACTUALIZADO</span>
                </div>

                <div class="wx-compare">
                    ${wxCard("🟢 Origen", o, wo)}
                    ${wxCard("🔴 Destino", d, wd)}
                </div>

            </section>

            <section class="trip-summary">
                <div class="trip-summary-heading beyond-heading">
                    <div>
                        <span class="label beyond-eyebrow">✦ MÁS ALLÁ DEL DESTINO</span>
                        <h3>El camino también importa</h3>
                        <p>No solo descubras a dónde llegar. Anticípate a lo que encontrarás durante el trayecto.</p>
                    </div>
                    <div class="trip-summary-icon beyond-icon">🌤️</div>
                </div>

                <div class="trip-route-line">
                    <div class="trip-point">
                        <span class="trip-dot origin-dot"></span>
                        <div>
                            <small>DONDE COMIENZA TODO</small>
                            <strong>${escapeHTML(o.short)}</strong>
                        </div>
                    </div>
                    <div class="trip-line"></div>
                    <div class="trip-point">
                        <span class="trip-dot destination-dot"></span>
                        <div>
                            <small>HACIA DONDE VAS</small>
                            <strong>${escapeHTML(d.short)}</strong>
                        </div>
                    </div>
                </div>

                <div class="trip-stats">
                    <div class="trip-stat">
                        <span>📏 El camino por recorrer</span>
                        <strong id="summaryDistance">—</strong>
                    </div>
                    <div class="trip-stat">
                        <span>⏱️ Tiempo en el camino</span>
                        <strong id="summaryTime">—</strong>
                    </div>
                    <div class="trip-stat">
                        <span>🚘 Tu forma de viajar</span>
                        <strong id="summaryTransport">—</strong>
                    </div>
                </div>

                <div class="trip-advice ${advice.level}" id="summaryAdvice">
                    <div class="trip-advice-icon">${advice.level === "bad" ? "⛈️" : advice.level === "warn" ? "⚠️" : "☀️"}</div>
                    <div>
                        <strong>${advice.title}</strong>
                        <ul>
                            ${advice.tips.map(tip => `<li>${escapeHTML(tip)}</li>`).join("")}
                        </ul>
                    </div>
                </div>

                <div class="save-trip-actions">
                    <button type="button" class="save-trip-btn" id="saveTripBtn">
                        <span>＋</span> Guardar este recorrido en Mis viajes
                    </button>
                    <small>Tu recorrido quedará almacenado en el servidor para consultarlo después.</small>
                </div>
            </section>

        </div>

        <div class="success-footer">
            <span>✓</span>
            Ruta y clima sincronizados con éxito.
        </div>`;

    const routeOptions = $("routeOptions");

    if (routeOptions) {
        routeOptions.addEventListener("click", (event) => {
            const chip = event.target.closest(".route-chip");

            if (chip) {
                selectRoute(Number(chip.dataset.i));
            }
        });
    }

    drawMap();

    const saveTripBtn = $("saveTripBtn");
    if (saveTripBtn) {
        saveTripBtn.addEventListener("click", saveCurrentTrip);
    }
}

// DIAGNÓSTICO DE ERRORES

/* ERROR Y DIAGNÓSTICO: informa del problema y ejecuta pruebas para identificar servicios caídos. */
async function mostrarErrorConDiagnostico(title, message) {
    showMessage(
        "🔎",
        title,
        `${message}<br><br>Revisando qué servicios responden...`
    );

    const results = await runDiagnostics();

    showMessage(
        "📡",
        title,
        `${message}${diagnosticHTML(results)}`
    );
}

// BÚSQUEDA PRINCIPAL

/* BÚSQUEDA PRINCIPAL: valida datos, localiza los puntos y consulta ruta y clima. */
async function buscar() {
    const currentToken = ++searchToken;

    const originText = originInput.value.trim();
    const destinationText = destInput.value.trim();

    if (!originText || !destinationText) {
        showMessage(
            "⚠️",
            "Faltan datos",
            "Escribe un origen y un destino, o usa el botón 📍 para tu ubicación."
        );

        return;
    }

    hideSuggestions(originInput);
    hideSuggestions(destInput);
    searchBtn.disabled = true;
    loading.classList.remove("hidden");

    let step = "buscar el origen";

    try {
        let origin;

        const usesGPS =
            originInput.dataset.lat &&
            originInput.dataset.lon && originText === "Mi ubicación actual";

        if (usesGPS) {
            origin = {
                lat: Number(originInput.dataset.lat),
                lon: Number(originInput.dataset.lon),
                name: "Mi ubicación actual",
                short: "Mi ubicación"
            };
        } else if (originInput.dataset.lat && originInput.dataset.lon) {
            origin = {
                lat: Number(originInput.dataset.lat),
                lon: Number(originInput.dataset.lon),
                name: originInput.dataset.placeName || originText,
                short: originInput.dataset.short || originText.split(",")[0]
            };
        } else {
            origin = await geocode(originText);

            if (!origin) {
                showMessage(
                    "🛑",
                    "Origen no encontrado",
                    `No se encontraron datos para "${escapeHTML(originText)}". Prueba con el nombre completo.`
                );

                return;
            }

            await sleep(1100);
        }

        if (currentToken !== searchToken) return;

        step = "buscar el destino";

        const destination = destInput.dataset.lat && destInput.dataset.lon
            ? {
                lat: Number(destInput.dataset.lat),
                lon: Number(destInput.dataset.lon),
                name: destInput.dataset.placeName || destinationText,
                short: destInput.dataset.short || destinationText.split(",")[0]
            }
            : await geocode(destinationText);

        if (!destination) {
            showMessage(
                "🛑",
                "Destino no encontrado",
                `No se encontraron datos para "${escapeHTML(destinationText)}". Prueba con el nombre completo.`
            );

            return;
        }

        if (currentToken !== searchToken) return;

        step = "calcular la ruta y el clima";

        const transport = mode;

        const [
            routeResult,
            originWeather,
            destinationWeather
        ] = await Promise.all([
            getRoutes(transport, origin, destination),

            getWeather(
                origin.lat,
                origin.lon
            ),

            getWeather(
                destination.lat,
                destination.lon
            )
        ]);

        if (currentToken !== searchToken) return;

        if (!routeResult.routes) {
            await mostrarErrorConDiagnostico(
                "No se pudo calcular la ruta",

                `Los servidores de rutas no respondieron (${escapeHTML(routeResult.fallos.join(" | "))}).`
            );

            return;
        }

        step = "mostrar el resultado";

        state = {
            o: origin,
            d: destination,
            routes: routeResult.routes,
            wo: originWeather,
            wd: destinationWeather,
            transport,
            sel: 0
        };

        renderResult();

    } catch (error) {
        console.error(
            "Error durante la búsqueda:",
            error
        );

        const detail = error.details
            ? error.details.map(escapeHTML).join("<br>")
            : escapeHTML(error.message || error);

        if (currentToken === searchToken) {
            await mostrarErrorConDiagnostico(
                "Error de conexión",

                `No se pudo ${step}.<br><small style="color:#5e82a6">${detail}</small>`
            );
        }

    } finally {
        if (currentToken === searchToken) {
            loading.classList.add("hidden");
            searchBtn.disabled = false;
        }
    }
}

// EVENTOS
// Conecta el botón de búsqueda y la tecla Enter con la función principal.

searchBtn.addEventListener("click", buscar);

[originInput, destInput].forEach(input => {
    input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            buscar();
        }
    });
});


// API REST: BIBLIOTECA "MIS VIAJES"
// Esta sección consulta y modifica los recorridos guardados mediante el backend.
/* API DE MIS VIAJES: dirección del backend que administra los recorridos guardados. */
const TRIPS_API = "/api/trips";

/* PETICIONES A LA API: centraliza solicitudes HTTP y manejo de respuestas y errores. */
async function tripsRequest(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    });
    const payload = response.status === 204 ? null : await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error || `Error HTTP ${response.status}`);
    return payload;
}

/* AVISOS: muestra mensajes de estado en la sección Mis viajes. */
function tripNotice(message, isError = false) {
    const status = $("tripsStatus");
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("error", isError);
}

/* CARGAR VIAJES: solicita al servidor el historial y actualiza la pantalla. */
async function loadSavedTrips() {
    try {
        const trips = await tripsRequest(TRIPS_API);
        renderSavedTrips(trips);
        tripNotice(`${trips.length} ${trips.length === 1 ? "recorrido guardado" : "recorridos guardados"}`);
    } catch (error) {
        tripNotice(`No se pudo conectar con el servidor: ${error.message}. Inicia la aplicación con npm start.`, true);
    }
}

/* MOSTRAR VIAJES: dibuja una tarjeta por recorrido o un aviso si no hay viajes. */
function renderSavedTrips(trips) {
    const list = $("savedTripsList");
    if (!list) return;
    if (!trips.length) {
        list.innerHTML = `<div class="trips-empty"><span>🗺️</span><strong>Tu próxima aventura empieza aquí</strong><p>Calcula una ruta y selecciona “Guardar este recorrido” para crear tu primera tarjeta.</p></div>`;
        return;
    }
    list.innerHTML = trips.map(trip => `
        <article class="saved-trip-card" data-trip-id="${escapeHTML(trip.id)}">
            <div class="saved-trip-topline"><span>✦ RECORRIDO GUARDADO</span><time>${new Date(trip.updatedAt || trip.createdAt).toLocaleDateString("es-MX")}</time></div>
            <h3>${escapeHTML(trip.title)}</h3>
            <div class="saved-trip-route"><span>🟢 ${escapeHTML(trip.origin.name)}</span><b>→</b><span>🔴 ${escapeHTML(trip.destination.name)}</span></div>
            <div class="saved-trip-metrics"><span>📏 ${escapeHTML(trip.distanceLabel)}</span><span>⏱️ ${escapeHTML(trip.durationLabel)}</span><span>${escapeHTML(trip.transportLabel)}</span></div>
            ${trip.notes ? `<p class="saved-trip-notes">${escapeHTML(trip.notes)}</p>` : ""}
            <div class="saved-trip-actions">
                <button type="button" class="trip-edit-btn" data-action="edit" data-id="${escapeHTML(trip.id)}">✎ Editar</button>
                <button type="button" class="trip-delete-btn" data-action="delete" data-id="${escapeHTML(trip.id)}">⌫ Eliminar</button>
            </div>
        </article>`).join("");
}

/* GUARDAR VIAJE: envía los datos de la ruta seleccionada mediante POST. */
async function saveCurrentTrip() {
    if (!state) return;
    const route = state.routes[state.sel || 0];
    if (!route) return;
    const title = `${state.o.short} → ${state.d.short}`;
    const button = $("saveTripBtn");
    if (button) button.disabled = true;
    try {
        await tripsRequest(TRIPS_API, {
            method: "POST",
            body: JSON.stringify({
                title,
                origin: { name: state.o.name, lat: state.o.lat, lon: state.o.lon },
                destination: { name: state.d.name, lat: state.d.lat, lon: state.d.lon },
                distance: route.distance,
                duration: route.duration,
                distanceLabel: fmtDist(route.distance),
                durationLabel: fmtTime(route.duration),
                transport: state.transport,
                transportLabel: MODE_LABEL[state.transport] || state.transport,
                notes: ""
            })
        });
        tripNotice("¡Recorrido guardado correctamente!");
        await loadSavedTrips();
    } catch (error) {
        tripNotice(`No se pudo guardar el recorrido: ${error.message}`, true);
    } finally {
        if (button) button.disabled = false;
    }
}

/* EDITAR VIAJE: modifica título y notas del recorrido mediante PUT. */
async function editSavedTrip(id) {
    try {
        const trips = await tripsRequest(TRIPS_API);
        const trip = trips.find(item => item.id === id);
        if (!trip) return;
        const title = prompt("Nuevo nombre para este viaje:", trip.title);
        if (title === null) return;
        const notes = prompt("Agrega una nota (opcional):", trip.notes || "");
        if (notes === null) return;
        await tripsRequest(`${TRIPS_API}/${encodeURIComponent(id)}`, {
            method: "PUT",
            body: JSON.stringify({ title: title.trim(), notes: notes.trim() })
        });
        await loadSavedTrips();
        tripNotice("Recorrido actualizado correctamente.");
    } catch (error) {
        tripNotice(`No se pudo actualizar: ${error.message}`, true);
    }
}

/* ELIMINAR VIAJE: solicita confirmación y borra el recorrido mediante DELETE. */
async function deleteSavedTrip(id) {
    if (!confirm("¿Seguro que quieres eliminar este recorrido de Mis viajes?")) return;
    try {
        await tripsRequest(`${TRIPS_API}/${encodeURIComponent(id)}`, { method: "DELETE" });
        await loadSavedTrips();
        tripNotice("Recorrido eliminado correctamente.");
    } catch (error) {
        tripNotice(`No se pudo eliminar: ${error.message}`, true);
    }
}

$("savedTripsList")?.addEventListener("click", event => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const { action, id } = button.dataset;
    if (action === "edit") editSavedTrip(id);
    if (action === "delete") deleteSavedTrip(id);
});

loadSavedTrips();
