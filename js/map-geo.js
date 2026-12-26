/** Shared official BIG tile geometry. Only one service and a bounded Bandung demo area. */
export const BIG_MAPSERVER='https://geoservices.big.go.id/rbi/rest/services/BASEMAP/Rupabumi_Indonesia/MapServer';
export const BIG_TILE_TEMPLATE=BIG_MAPSERVER+'/tile/{z}/{y}/{x}';
export const BIG_PROXY_TEMPLATE='/api/map-tile?z={z}&x={x}&y={y}';
export const REFERENCE_VIEW=Object.freeze({latitude:-6.9745,longitude:107.6303,zoom:14});
// Approximate rectangular viewport scope; these are not administrative boundaries.
export const VIEW_BOUNDS=Object.freeze({south:-7.35,north:-6.45,west:107.0,east:108.35});
export const MAP_MIN_ZOOM=10, MAP_MAX_ZOOM=17;
// Guard area for edge tiles at low zoom; proxy cannot relay global map tiles.
export const PROXY_BOUNDS=Object.freeze({south:-7.95,north:-5.9,west:106.35,east:109.0});
export function tileURL(z,x,y){
  if(![z,x,y].every(Number.isInteger)||z<0||z>23||x<0||y<0||x>=2**z||y>=2**z)throw new Error('Invalid Web Mercator tile');
  return `${BIG_MAPSERVER}/tile/${z}/${y}/${x}`;
}
export function tileAt(latitude,longitude,zoom){
  if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>85.05112878||longitude< -180||longitude>=180||!Number.isInteger(zoom)||zoom<0||zoom>23)throw new Error('Invalid Web Mercator coordinate');
  const n=2**zoom,rad=latitude*Math.PI/180;
  return {z:zoom,x:Math.min(n-1,Math.max(0,Math.floor((longitude+180)/360*n))),y:Math.min(n-1,Math.max(0,Math.floor((1-Math.asinh(Math.tan(rad))/Math.PI)/2*n)))};
}
export function allowedProxyTile(z,x,y){
  if(![z,x,y].every(Number.isInteger)||z<MAP_MIN_ZOOM||z>MAP_MAX_ZOOM||x<0||y<0||x>=2**z||y>=2**z)return false;
  const n=2**z;const lon=column=>column/n*360-180,lat=row=>Math.atan(Math.sinh(Math.PI*(1-2*row/n)))*180/Math.PI;
  const tile={west:lon(x),east:lon(x+1),north:lat(y),south:lat(y+1)};
  return tile.west<=PROXY_BOUNDS.east&&tile.east>=PROXY_BOUNDS.west&&tile.south<=PROXY_BOUNDS.north&&tile.north>=PROXY_BOUNDS.south;
}
export function inViewBounds(latitude,longitude){return latitude>=VIEW_BOUNDS.south&&latitude<=VIEW_BOUNDS.north&&longitude>=VIEW_BOUNDS.west&&longitude<=VIEW_BOUNDS.east;}
// In deployed app, relay public BIG tile through the same-origin Vercel function; localhost development remains direct.
// No automatic direct fallback after a relay rejection (avoid bypassing authority/access constraints).
export function tileTemplateFor(location){
  const host=location?.hostname||'';
  return !host||['localhost','127.0.0.1','::1','[::1]'].includes(host)||location?.protocol==='file:'?BIG_TILE_TEMPLATE:BIG_PROXY_TEMPLATE;
}
