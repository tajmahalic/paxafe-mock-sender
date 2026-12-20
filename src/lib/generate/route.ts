/** Route presets and position along a route. Places come from the supplied samples. */

export interface Place {
  label: string;
  lat: number;
  lon: number;
  address: string;
}

export interface Route {
  from: Place;
  to: Place;
}

const PHARR: Place = {
  label: "Pharr, TX",
  lat: 26.09891,
  lon: -98.18494,
  address: "1460 E Hi Line Rd, Pharr, TX 78577, USA",
};
const BRONX: Place = {
  label: "Bronx, NY",
  lat: 40.815468,
  lon: -73.8805,
  address: "772 Edgewater Rd, Bronx, NY 10474, USA",
};
const SAN_FRANCISCO: Place = {
  label: "San Francisco, CA",
  lat: 37.7749,
  lon: -122.4194,
  address: "San Francisco, CA 94102, USA",
};
const RICHMOND: Place = {
  label: "Richmond, VA",
  lat: 37.5407,
  lon: -77.436,
  address: "Richmond, VA 23219, USA",
};
const EVANSVILLE: Place = {
  label: "Evansville, IN",
  lat: 37.9716,
  lon: -87.5711,
  address: "Evansville, IN 47708, USA",
};
const MADISON: Place = {
  label: "Madison, WI",
  lat: 43.0731,
  lon: -89.4012,
  address: "Madison, WI 53703, USA",
};

export const ROUTE_PRESETS: Record<string, Route> = {
  "pharr-bronx": { from: PHARR, to: BRONX },
  "sf-richmond": { from: SAN_FRANCISCO, to: RICHMOND },
  "evansville-madison": { from: EVANSVILLE, to: MADISON },
};

/** Linear interpolation; at `count` readings the first is `from` and the last is `to`. */
export function positionAt(route: Route, index: number, count: number): { lat: number; lon: number } {
  const t = count <= 1 ? 0 : index / (count - 1);
  return {
    lat: route.from.lat + (route.to.lat - route.from.lat) * t,
    lon: route.from.lon + (route.to.lon - route.from.lon) * t,
  };
}
