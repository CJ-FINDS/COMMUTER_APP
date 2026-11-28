
const admin = require("firebase-admin");

const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const COLLECTION = "destinations";

// Cebu City administrative boundary.
// The collector uses mapped geographic features inside this area.
const QUERY = `
[out:json][timeout:180];

area["name"="Cebu City"]["boundary"="administrative"]->.cebu;

(
  nwr(area.cebu)["name"]["amenity"];
  nwr(area.cebu)["name"]["shop"];
  nwr(area.cebu)["name"]["tourism"];
  nwr(area.cebu)["name"]["leisure"];
  nwr(area.cebu)["name"]["public_transport"];
  nwr(area.cebu)["name"]["railway"];
  nwr(area.cebu)["name"]["highway"="bus_stop"];
  nwr(area.cebu)["name"]["building"="transportation"];
  nwr(area.cebu)["name"]["office"];
);

out center tags;
`;

function categorize(tags = {}) {
  if (tags.amenity === "hospital") return "hospital";
  if (tags.amenity === "school") return "school";
  if (tags.amenity === "university") return "university";
  if (tags.amenity === "clinic") return "clinic";
  if (tags.amenity === "bus_station") return "terminal";
  if (tags.shop === "mall") return "shopping_mall";
  if (tags.tourism) return "tourist_attraction";
  if (tags.public_transport) return "transport";
  if (tags.highway === "bus_stop") return "transport";
  if (tags.amenity) return "amenity";
  if (tags.shop) return "commercial";
  if (tags.leisure) return "recreation";
  if (tags.railway) return "transport";
  if (tags.office) return "office";

  return "other";
}

async function getDestinations() {
  console.log("Requesting Cebu City data from OpenStreetMap...");

  const response = await fetch(OVERPASS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "CebuCommuterDestinationCollector/1.0"
    },
    body: new URLSearchParams({ data: QUERY })
  });

  if (!response.ok) {
    throw new Error(
      `OpenStreetMap returned HTTP ${response.status}`
    );
  }

  const data = await response.json();

  return data.elements
    .map((item) => {
      const tags = item.tags || {};
      const latitude = item.lat ?? item.center?.lat;
      const longitude = item.lon ?? item.center?.lon;

      if (!tags.name || latitude == null || longitude == null) {
        return null;
      }

      return {
        id: `osm_${item.type}_${item.id}`,
        name: tags.name,
        category: categorize(tags),
        city: "Cebu City",
        location: new admin.firestore.GeoPoint(
          latitude,
          longitude
        ),
        source: "OpenStreetMap",
        sourceId: `${item.type}/${item.id}`,
        sourceUrl: `https://www.openstreetmap.org/${item.type}/${item.id}`,
        verified: false,
        tags: tags,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      };
    })
    .filter(Boolean);
}

async function saveDestinations(db, destinations) {
  let saved = 0;

  // Stay below Firestore's 500-write batch limit.
  for (let i = 0; i < destinations.length; i += 400) {
    const batch = db.batch();
    const chunk = destinations.slice(i, i + 400);

    for (const destination of chunk) {
      const { id, ...data } = destination;
      const ref = db.collection(COLLECTION).doc(id);

      batch.set(ref, data, { merge: true });
    }

    await batch.commit();
    saved += chunk.length;

    console.log(`Saved ${saved}/${destinations.length}`);
  }

  return saved;
}

async function main() {
  const credentials = JSON.parse(
    process.env.FIREBASE_SERVICE_ACCOUNT
  );

  admin.initializeApp({
    credential: admin.credential.cert(credentials)
  });

  const db = admin.firestore();

  const destinations = await getDestinations();

  console.log(`Found ${destinations.length} named locations.`);

  if (destinations.length === 0) {
    throw new Error(
      "No destinations found. Check the Cebu City boundary query."
    );
  }

  const saved = await saveDestinations(db, destinations);

  console.log(`Successfully processed ${saved} destinations.`);
  console.log("Collection: destinations");
}

main().catch((error) => {
  console.error("Collector failed:", error);
  process.exit(1);
});
