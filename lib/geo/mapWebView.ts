export function createMapSource(cartoApiKey: string | undefined) {
  return {
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
        <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
        <style>
          html, body { margin:0; height:100%; }
          #map { height:100%; width:100%; }
          .leaflet-top.leaflet-left {
            top: 4%;
            left: 2%;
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
          let markerLayer = L.layerGroup().addTo(map);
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

          const postViewportBounds = () => {
            const bounds = map.getBounds();
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'viewport_change',
              north: bounds.getNorth(),
              south: bounds.getSouth(),
              east: bounds.getEast(),
              west: bounds.getWest(),
              zoom: map.getZoom()
            }));
          };

          const markers = new Map();
          window.setCoordinates = ({ changed, removed, reset, fit }) => {
            if (reset) {
              markerLayer.clearLayers();
              markers.clear();
            }
            removed.forEach(key => {
              const marker = markers.get(key);
              if (marker) markerLayer.removeLayer(marker);
              markers.delete(key);
            });
            changed.forEach(c => {
              const additionalCount = Math.max(0, Number(c.count ?? 1) - 1);
              const badgeHtml =
                additionalCount > 0
                  ? '<div class="count-badge">+' + additionalCount + '</div>'
                  : "";
              const iconHtml = '<div class="custom-marker">' +
                '<div class="photo-frame">' +
                  '<img src="' + c.markerUri + '">' +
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
              const customIcon = L.divIcon({
                html: iconHtml,
                className: 'custom-marker',
                iconSize: [80, 120],
                iconAnchor: [40, 120]
              });
              const existing = markers.get(c.sourceUri);
              if (existing) {
                existing.setLatLng([c.latitude, c.longitude]).setIcon(customIcon);
                return;
              }
              const key = c.sourceUri;
              const marker = L.marker([c.latitude, c.longitude], { icon: customIcon })
                .addTo(markerLayer)
                .on('click', () => {
                  window.ReactNativeWebView.postMessage(JSON.stringify({
                    type: 'marker_click', sourceUri: key,
                  }));
                });
              markers.set(key, marker);
            });

            if (markers.size && fit) {
              const bounds = L.latLngBounds(Array.from(markers.values(), m => m.getLatLng()));
              map.fitBounds(bounds.pad(0.2), {
                maxZoom: 12.4,
              });
            }

            postViewportBounds();
          };
          map.whenReady(() => {
            postViewportBounds();
          });
          map.on('moveend zoomend', () => {
            postViewportBounds();
          });
        </script>
      </body>
      </html>
    `,
  };
}
