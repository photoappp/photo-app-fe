import {
  FALLBACK_MARKER_URI,
  MAP_CLUSTER_DETAIL_RADIUS_PX,
  MAP_CLUSTER_DETAIL_ZOOM,
  MAP_CLUSTER_RADIUS_PX,
  MAP_MARKER_THUMBNAIL_REQUEST_MAX,
} from "@/lib/geo/photoMarkers";

export function createMapSource(cartoApiKey: string | undefined) {
  return {
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
        <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
        <!-- 2026.12.18 거리 기반 사진 묶음 — Leaflet.markercluster by yen -->
        <link rel="stylesheet" href="https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css"/>
        <script src="https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js"></script>
        <style>
          html, body { margin:0; height:100%; }
          #map { height:100%; width:100%; }
          .leaflet-top.leaflet-left {
            top: 4%;
            left: 2%;
          }
          .leaflet-bar.leaflet-control-zoom a {
            width: 48px;
            height: 48px;
            line-height: 48px;
          }
            // 2026-03-18 custom marker style by yen
            .custom-marker {
              display: flex !important;
                  flex-direction: column !important;
                  align-items: center !important;
                  width: 80px !important;
                  height: 140px !important;
                  background: transparent !important;
              }
              .custom-marker .photo-frame {
              width: 80px !important;
                  height: 80px !important;
                  background: linear-gradient(135deg, #4facfe, #a855f7) !important;
                  padding: 6px !important;
                  border-radius: 20px !important;
                  box-sizing: border-box !important;
                  overflow: hidden !important;
                  position: relative !important;
              }
              .custom-marker .photo-frame img {
              width: 100% !important;
                  height: 100% !important;
                  object-fit: cover !important;
                  border-radius: 15px !important;
                  display: block !important;
              }
              .custom-marker .photo-frame .count-badge {
                position: absolute;
                right: 4px;
                bottom: 4px;
                min-width: 24px;
                height: 24px;
                padding: 0 7px;
                border-radius: 999px;
                background: rgba(91, 33, 182, 0.92);
                color: #fff;
                font-size: 12px;
                font-weight: 800;
                line-height: 24px;
                text-align: center;
                box-shadow: 0 4px 10px rgba(0,0,0,0.18);
              }
              .connector-line {
                width: 1px;
                height: 30px;
                background: #a855f7;
                margin: 0 auto !important;
              }
              .target-container {
                position: relative; /* CRITICAL: Creates positioning context */
                width: 40px;        /* Total width including white ring */
                height: 40px;       /* Total height */
                margin: 0 auto;    /* Centers it horizontally if needed */
                display: flex;
                align-items: center;
                justify-content: center;

                /* Slight drop shadow to pop from the background */
                box-shadow: 0 4px 10px rgba(0,0,0,0.1);
                border-radius: 50%;
              }
              /* 2. The crosshair lines (transparent purple, overlapping) */
              .line {
                position: absolute;
                background-color: #8a2be2;
                opacity: 0.5; /* Transparent purple */
                z-index: 10;
              }
              .horizontal {
                width: 100%; /* Spans the container */
                height: 1px;  /* Thin lines */
              }
              .vertical {
                width: 1px;
                height: 100%; /* Spans the container */
              }
              /* 3. The nested circles (The Target) */
              .circle {
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
              }
              .outer {
                width: 32px; /* Inner circle size (white) */
                height: 32px;
                background-color: white;
                z-index: 1; /* Puts target above the lines */
              }
              .middle-gradient {
                width: 22px; /* Middle ring (main purple) */
                height: 22px;
                background: linear-gradient(135deg, #4facfe 0%, #8a2be2 100%);
              }
              .middle-white {
                width: 16px; /* Middle ring (white) */
                height: 16px;
                background-color: white;
              }
              .inner {
                width: 8px; /* Inner point (white) */
                height: 8px;
                background: linear-gradient(135deg, #4facfe 0%, #8a2be2 100%);
              }

        </style>
      </head>
      <body>
        <div id="map"></div>
        <script>
          // Initialize map centered at first photo or world
          const map = L.map('map').setView([0,0], 2);
          const countryPane = map.createPane('photoCountries');
          countryPane.style.zIndex = 350;
          countryPane.style.pointerEvents = 'none';
          const countryRenderer = L.canvas({ pane: 'photoCountries' });
          const countryLayer = L.layerGroup().addTo(map);
          let countryOutlineChunks = [];

          function decodeOutline(encoded) {
            const points = [];
            let index = 0;
            let latitude = 0;
            let longitude = 0;
            function readDelta() {
              let value = 0;
              let shift = 0;
              let byte;
              do {
                byte = encoded.charCodeAt(index++) - 63;
                value |= (byte & 31) << shift;
                shift += 5;
              } while (byte >= 32);
              return value & 1 ? ~(value >> 1) : value >> 1;
            }
            while (index < encoded.length) {
              latitude += readDelta();
              longitude += readDelta();
              points.push([latitude / 10000, longitude / 10000]);
            }
            return points;
          }

          window.setPhotoCountryOutlines = (chunk, first, last) => {
            if (first) countryOutlineChunks = [];
            countryOutlineChunks.push(chunk);
            if (!last) return;
            const countries = JSON.parse(countryOutlineChunks.join(''));
            countryOutlineChunks = [];
            countryLayer.clearLayers();
            for (const polygons of countries) {
              L.polygon(polygons.map((rings) => rings.map(decodeOutline)), {
                renderer: countryRenderer,
                pane: 'photoCountries',
                interactive: false,
                color: '#064AD9',
                weight: 1,
                opacity: 0.55,
                fillOpacity: 0.19,
              }).addTo(countryLayer);
            }
          };

          // 2026-03-18 CartoDB Voyager tiles (more colorful, works on both iOS and Android)
          /* 2026.10.25 CARTO가 2025년부터 키를 요구한다. 키 없이 요청하면 'API KEY REQUIRED'가
             적힌 플레이스홀더 PNG를 HTTP 200으로 돌려줘서 지도 전체가 그 이미지로 덮였다.
             - 파라미터 이름은 api_key가 아니라 key
             - 키를 쓸 때는 서브도메인(a~d) 없이 basemaps.cartocdn.com 단일 호스트
             - 래스터 타일은 zoom 18까지만 허용(19 이상은 403) → maxZoom 19에서 18로 낮춤 by Claude */
          L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${cartoApiKey ?? ""}', {
            maxZoom: 18,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
          }).addTo(map);

          /* 2026.12.18 화면 기준 격자 대신 거리 기반 묶음(Leaflet.markercluster) — 사진마다 마커 하나를 두고
             묶음은 화면 거리로 계산(축소하면 묶이고 확대하면 나뉨, 이동해도 묶음이 바뀌지 않음).
             묶음은 가장 최근 사진 썸네일 + '+N' 배지로 묶음 중심에 표시, 누르면 묶음의 사진을 최신순으로 엶(기존 동작 유지).
             앱은 바뀐 사진/빠진 사진만 보내고(setCoordinates), 썸네일이 생기면 그 마커 아이콘만 교체해 깜박임 없음.
             썸네일은 화면에 보이는 묶음 대표 사진만 화면 중앙부터 앱에 요청(thumbnail_request) by yen */
          const FALLBACK_MARKER_URI = ${JSON.stringify(FALLBACK_MARKER_URI)};
          const markersByUri = new Map();

          function takenValue(photo) {
            const value = photo && photo.takenAt;
            return typeof value === 'number' && Number.isFinite(value) ? value : -Infinity;
          }
          function hasThumbnail(photo) {
            return !!(photo && photo.markerUri);
          }
          /* 대표 사진: 가장 최근에 찍은 사진, 같으면 썸네일 있는 사진, 그다음 주소 순(항상 같은 결과) */
          function isNewer(candidate, current) {
            if (!current) return true;
            const a = takenValue(candidate);
            const b = takenValue(current);
            if (a !== b) return a > b;
            if (hasThumbnail(candidate) !== hasThumbnail(current)) return hasThumbnail(candidate);
            return String(candidate.sourceUri) > String(current.sourceUri);
          }
          function newestMarker(markers) {
            let best = null;
            for (const marker of markers) {
              if (!best || isNewer(marker.options.photo, best.options.photo)) best = marker;
            }
            return best;
          }
          function photoIcon(markerUri, count) {
            const additionalCount = Math.max(0, count - 1);
            const badgeHtml = additionalCount > 0
              ? '<div class="count-badge">+' + additionalCount + '</div>'
              : '';
            const iconHtml = '<div class="custom-marker">' +
              '<div class="photo-frame">' +
                '<img src="' + (markerUri || FALLBACK_MARKER_URI) + '">' +
                badgeHtml +
              '</div>' +
              '<div class="connector-line"></div>' +
              '<div class="target-container">' +
                '<div class="line horizontal"></div>' +
                '<div class="line vertical"></div>' +
                '<div class="circle outer">' +
                  '<div class="circle middle-gradient">' +
                    '<div class="circle middle-white">' +
                    '<div class="circle inner"></div>' +
                  '</div>'+
                  '</div>'+
                '</div>'+
              '</div>'+
            '</div>';
            return L.divIcon({
              html: iconHtml,
              className: 'custom-marker',
              iconSize: [80, 120],
              iconAnchor: [40, 120]
            });
          }
          /* 누른 마커/묶음의 사진 주소를 최신순으로 앱에 전달(날짜·도시 등은 앱이 가진 정보로 채움) */
          function postPhotos(markers) {
            const sourceUris = markers
              .map((marker) => marker.options.photo)
              /* 2026.12.18 찍은 시각이 같은 사진이 있으면 묶음 썸네일(Busan 3)과 사진 보기 첫 장(Seoul 10)이 달랐음 —
                 묶음 대표 사진과 같은 규칙(isNewer: 최신 → 썸네일 있는 사진 → 주소 순)으로 정렬해 첫 장 = 썸네일 사진 by yen */
              .sort((a, b) => (isNewer(a, b) ? -1 : isNewer(b, a) ? 1 : 0))
              .map((photo) => photo.sourceUri);
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'marker_click',
              sourceUris,
            }));
          }

          const clusterLayer = L.markerClusterGroup({
            maxClusterRadius: (zoom) =>
              zoom >= ${MAP_CLUSTER_DETAIL_ZOOM}
                ? ${MAP_CLUSTER_DETAIL_RADIUS_PX}
                : ${MAP_CLUSTER_RADIUS_PX},
            showCoverageOnHover: false,
            zoomToBoundsOnClick: false,
            spiderfyOnMaxZoom: false,
            chunkedLoading: true,
            iconCreateFunction: (cluster) => {
              const markers = cluster.getAllChildMarkers();
              const representative = newestMarker(markers);
              return photoIcon(representative.options.photo.markerUri, markers.length);
            },
          });
          clusterLayer.on('clusterclick', (event) => {
            postPhotos(event.layer.getAllChildMarkers());
          });
          map.addLayer(clusterLayer);

          /* 화면에 보이는 마커/묶음의 대표 사진 중 썸네일이 없는 것을 화면 중앙부터 앱에 요청.
             요청할 때마다 화면 기준으로 다시 고름 — 앱은 새 요청이 오면 이전 요청을 멈추고, 이미 만든 썸네일은 캐시로 바로 돌려줌 */
          let thumbnailTimer = null;
          function requestVisibleThumbnails() {
            const mapBounds = map.getBounds().pad(0.1);
            const center = map.latLngToContainerPoint(map.getCenter());
            const requested = new Set();
            const candidates = [];
            // Leaflet mounts visible markers and cluster icons on the map.
            map.eachLayer((parent) => {
              if (typeof parent.getLatLng !== 'function' ||
                  (!parent.getAllChildMarkers && !parent.options?.photo)) return;
              if (!mapBounds.contains(parent.getLatLng())) return;
              const representative = parent.getAllChildMarkers
                ? newestMarker(parent.getAllChildMarkers())
                : parent;
              const photo = representative?.options.photo;
              if (!photo || markersByUri.get(photo.sourceUri) !== representative ||
                  hasThumbnail(photo) || requested.has(photo.sourceUri)) return;
              requested.add(photo.sourceUri);
              candidates.push({
                sourceUri: photo.sourceUri,
                distance: map.latLngToContainerPoint(parent.getLatLng()).distanceTo(center),
              });
            });
            if (candidates.length === 0) return;
            const sourceUris = candidates
              .sort((left, right) => left.distance - right.distance)
              .slice(0, ${MAP_MARKER_THUMBNAIL_REQUEST_MAX})
              .map((candidate) => candidate.sourceUri);
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'thumbnail_request',
              sourceUris,
            }));
          }
          function scheduleThumbnailRequest(delay = 250) {
            if (thumbnailTimer) clearTimeout(thumbnailTimer);
            thumbnailTimer = setTimeout(requestVisibleThumbnails, delay);
          }

          /* 앱이 보낸 변경분만 반영: changed = 새 사진 또는 위치/날짜/썸네일이 바뀐 사진, removed = 빠진 사진 주소 */
          window.setCoordinates = ({ changed, removed, reset, fit }) => {
            const toAdd = [];
            const toRemove = [];
            const refreshed = [];
            if (reset) {
              clusterLayer.clearLayers();
              markersByUri.clear();
            }
            removed.forEach((key) => {
              const marker = markersByUri.get(key);
              if (marker) toRemove.push(marker);
              markersByUri.delete(key);
            });
            changed.forEach((photo) => {
              const existing = markersByUri.get(photo.sourceUri);
              if (existing) {
                const position = existing.getLatLng();
                if (position.lat === photo.latitude && position.lng === photo.longitude) {
                  const iconChanged = existing.options.photo.markerUri !== photo.markerUri;
                  existing.options.photo = photo;
                  if (iconChanged) existing.setIcon(photoIcon(photo.markerUri, 1));
                  refreshed.push(existing);
                  return;
                }
                /* 위치가 바뀌면 묶음을 다시 계산하도록 빼고 새로 넣음 */
                toRemove.push(existing);
              }
              const marker = L.marker([photo.latitude, photo.longitude], {
                icon: photoIcon(photo.markerUri, 1),
              });
              marker.options.photo = photo;
              marker.on('click', () => postPhotos([marker]));
              markersByUri.set(photo.sourceUri, marker);
              toAdd.push(marker);
            });
            if (toRemove.length > 0) clusterLayer.removeLayers(toRemove);
            if (toAdd.length > 0) clusterLayer.addLayers(toAdd);
            if (refreshed.length > 0) clusterLayer.refreshClusters(refreshed);

            if (fit && markersByUri.size > 0) {
              map.fitBounds(clusterLayer.getBounds().pad(0.2), {
                maxZoom: 12.4,
              });
            }
            // Initial fit has a known target. Coalesce user pans and cluster animations.
            scheduleThumbnailRequest(fit ? 0 : 250);
          };

          map.on('moveend', () => scheduleThumbnailRequest());
          clusterLayer.on('animationend', () => scheduleThumbnailRequest());
        </script>
      </body>
      </html>
    `,
  };
}
