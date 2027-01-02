import { useCallback, useEffect, useRef, useState } from "react";
import type { CircleMarker, Map as LeafletMap } from "leaflet";
import { LocateFixed, LoaderCircle, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  resolveLocationPlace,
  slugifyCity,
  type LocationDestination,
  type ResolvedLocation,
} from "@/lib/location-search";
import "leaflet/dist/leaflet.css";

const TILE_URL =
  import.meta.env["VITE_MAP_TILE_URL"] || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const PHOTON_BASE_URL = (
  import.meta.env["VITE_PHOTON_BASE_URL"] || "https://photon.komoot.io"
).replace(/\/+$/, "");
async function reverseGeocode(
  latitude: number,
  longitude: number,
  destinations: LocationDestination[],
  signal: AbortSignal,
): Promise<ResolvedLocation> {
  const url = new URL(`${PHOTON_BASE_URL}/reverse`);
  url.searchParams.set("lat", String(latitude));
  url.searchParams.set("lon", String(longitude));
  url.searchParams.set("lang", "en");

  const response = await fetch(url, { headers: { Accept: "application/json" }, signal });
  if (!response.ok) throw new Error("The city lookup service is unavailable.");

  const payload: unknown = await response.json();
  return resolveLocationPlace(payload, destinations);
}

function locationErrorMessage(error: GeolocationPositionError) {
  if (error.code === error.PERMISSION_DENIED) {
    return "Location permission was declined. You can still choose a city from the destination list.";
  }
  if (error.code === error.POSITION_UNAVAILABLE) return "Your location is unavailable right now.";
  if (error.code === error.TIMEOUT) return "Location lookup timed out. Please try again.";
  return "We could not read your location. Please choose a city from the destination list.";
}

export function LocationMapDialog({
  open,
  onOpenChange,
  destinations,
  onChooseCity,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  destinations: LocationDestination[];
  onChooseCity: (city: string, slug: string) => void;
}) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<CircleMarker | null>(null);
  const lookupRef = useRef<(latitude: number, longitude: number) => void>(() => undefined);
  const lookupBusyRef = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [place, setPlace] = useState<ResolvedLocation | null>(null);
  const [status, setStatus] = useState("");

  const lookupCoordinates = useCallback(
    async (latitude: number, longitude: number) => {
      if (lookupBusyRef.current) return;
      lookupBusyRef.current = true;
      const controller = new AbortController();
      requestRef.current = controller;
      setLocating(true);
      setPlace(null);
      setStatus("Finding the city for this location…");

      try {
        const result = await reverseGeocode(latitude, longitude, destinations, controller.signal);
        if (controller.signal.aborted) return;
        const leaflet = await import("leaflet");
        if (controller.signal.aborted) return;
        const map = mapRef.current;
        if (map) {
          map.setView([latitude, longitude], 13);
          if (markerRef.current) {
            markerRef.current.setLatLng([latitude, longitude]);
          } else {
            markerRef.current = leaflet
              .circleMarker([latitude, longitude], {
                radius: 9,
                color: "#ffffff",
                weight: 3,
                fillColor: "#087f78",
                fillOpacity: 1,
              })
              .addTo(map);
          }
        }
        setPlace(result);
        setStatus(
          result.destination
            ? `${result.destination.name} matches a destination in our listings.`
            : `Location found: ${result.city}. There may not be stays listed in this city yet.`,
        );
      } catch (error) {
        if (!controller.signal.aborted) {
          setStatus(
            error instanceof Error
              ? error.message
              : "City lookup failed. Please choose a city from the destination list.",
          );
        }
      } finally {
        if (requestRef.current === controller) {
          requestRef.current = null;
          lookupBusyRef.current = false;
          setLocating(false);
        }
      }
    },
    [destinations],
  );

  lookupRef.current = (latitude, longitude) => {
    void lookupCoordinates(latitude, longitude);
  };

  useEffect(() => {
    if (!open) return;

    let disposed = false;
    let createdMap: LeafletMap | null = null;
    setMapReady(false);
    setPlace(null);
    setStatus("");

    void import("leaflet")
      .then((leaflet) => {
        const element = mapElement.current;
        if (disposed || !element) return;

        const map = leaflet.map(element, {
          center: [12.8797, 121.774],
          zoom: 5,
          scrollWheelZoom: false,
        });
        createdMap = map;
        mapRef.current = map;
        leaflet
          .tileLayer(TILE_URL, {
            maxZoom: 19,
            attribution:
              '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
          })
          .addTo(map);
        map.on("click", (event) => lookupRef.current(event.latlng.lat, event.latlng.lng));
        setMapReady(true);
        requestAnimationFrame(() => map.invalidateSize());
      })
      .catch(() => setStatus("The map could not be loaded. You can still choose a city manually."));

    return () => {
      disposed = true;
      requestIdRef.current += 1;
      requestRef.current?.abort();
      requestRef.current = null;
      lookupBusyRef.current = false;
      createdMap?.remove();
      if (mapRef.current === createdMap) mapRef.current = null;
      markerRef.current = null;
    };
  }, [open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      requestIdRef.current += 1;
      requestRef.current?.abort();
      requestRef.current = null;
      lookupBusyRef.current = false;
      setPlace(null);
      setStatus("");
      setLocating(false);
      setMapReady(false);
    }
    onOpenChange(nextOpen);
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setStatus(
        "This browser does not support location access. Choose a city from the destination list.",
      );
      return;
    }
    const requestId = ++requestIdRef.current;
    setPlace(null);
    setLocating(true);
    setStatus("Requesting your location…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (requestId === requestIdRef.current) {
          lookupRef.current(coords.latitude, coords.longitude);
        }
      },
      (error) => {
        if (requestId !== requestIdRef.current) return;
        setLocating(false);
        setStatus(locationErrorMessage(error));
      },
      { enableHighAccuracy: false, maximumAge: 300_000, timeout: 15_000 },
    );
  };

  const selectedCity = place?.destination?.name ?? place?.city;
  const selectedSlug = place?.destination?.slug ?? (place ? slugifyCity(place.city) : "");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1rem)] max-w-3xl overflow-y-auto sm:w-full">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>Choose a city from the map</DialogTitle>
          <DialogDescription>
            Location is requested only when you choose Use my location. If you use your location or
            click the map, the selected coordinates are sent to Photon to identify a city. Map tile
            requests can reveal the approximate area to the configured tile provider. The app does
            not persist your coordinates.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={useCurrentLocation} disabled={!mapReady || locating}>
            {locating ? (
              <LoaderCircle aria-hidden="true" className="animate-spin" />
            ) : (
              <LocateFixed aria-hidden="true" />
            )}
            Use my location
          </Button>
          {place && selectedCity && selectedSlug && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onChooseCity(selectedCity, selectedSlug);
                handleOpenChange(false);
              }}
            >
              <MapPin aria-hidden="true" /> Use {selectedCity}
            </Button>
          )}
        </div>

        <div
          ref={mapElement}
          className="h-[min(52dvh,26rem)] min-h-64 w-full rounded-xl border border-border bg-muted"
          role="region"
          aria-label="Interactive OpenStreetMap. Select a point to identify its city."
        />
        <p className="min-h-5 text-sm text-muted-foreground" role="status" aria-live="polite">
          {status || (mapReady ? "You can click the map to look up a city." : "Loading map…")}
        </p>
        <p className="text-xs text-muted-foreground">
          Map data © OpenStreetMap contributors.{" "}
          <a
            className="underline underline-offset-4"
            href="https://www.openstreetmap.org/fixthemap"
            target="_blank"
            rel="noreferrer"
          >
            Report a map issue
          </a>
        </p>
      </DialogContent>
    </Dialog>
  );
}
