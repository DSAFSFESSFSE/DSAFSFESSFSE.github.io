/**
 * 中间 3D 演示区：上传模型 / 位移 / 视角 / 框选 / 分步删除 / 保存
 * 只叠加在原页面 .canvas-wrap 上，不改动其它任何结构。
 * 未上传模型时完全透明，不拦截原页面任何交互。
 */
import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from './vendor/jsm/controls/OrbitControls.js';
import { TransformControls } from './vendor/jsm/controls/TransformControls.js?v=20261130a';
import { mergeGeometries } from './vendor/jsm/utils/BufferGeometryUtils.js';

const MILK = '#faf8f2';

// 相机固定等效 200mm 长焦（全画幅 24mm 高），透视压缩、接近等轴效果；缩放只做推拉，不改焦距
const LENS_MM = 200;
const LENS_FOV = 2 * Math.atan(24 / (2 * LENS_MM)) * 180 / Math.PI;

// 在当前视角（不改变 FOV）下，把整个包围盒完整收进画面的推拉距离
// dir：从目标指向相机的方向；up：相机上方向（顶视图需换成 (0,0,-1)）
function fitDistanceFor(box, dirVec, upVec) {
  const aspect = Math.max(camera && camera.aspect ? camera.aspect : 1, 0.05);
  const fovV = LENS_FOV * Math.PI / 180;
  const fovH = 2 * Math.atan(Math.tan(fovV / 2) * aspect);
  const tanV = Math.tan(fovV / 2);
  const tanH = Math.tan(fovH / 2);

  const d = dirVec.clone().normalize();
  const up = (upVec ? upVec.clone() : new THREE.Vector3(0, 1, 0)).normalize();
  const right = new THREE.Vector3().crossVectors(up, d).normalize();
  const camUp = new THREE.Vector3().crossVectors(d, right).normalize();
  const center = box.getCenter(new THREE.Vector3());

  const p = new THREE.Vector3();
  let need = 0;
  for (let i = 0; i < 8; i++) {
    p.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z
    ).sub(center);
    const depth = p.dot(d);
    need = Math.max(
      need,
      depth + Math.abs(p.dot(right)) / tanH,
      depth + Math.abs(p.dot(camUp)) / tanV
    );
  }
  return Math.max(need * 1.16, 1e-4);
}

const CSS = `
.t3d-layer{position:absolute;inset:0;z-index:1;pointer-events:none;font-family:Arial,Helvetica,sans-serif;color:#0b1e3b;}
.t3d-canvas{position:absolute;inset:0;width:100%;height:100%;display:none;pointer-events:auto;touch-action:none;}
.t3d-layer.has-model .t3d-canvas{display:block;}
.t3d-layer.stage .t3d-canvas{display:block;}
.t3d-empty{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;
  gap:6px;pointer-events:none;z-index:2;font-family:Arial,Helvetica,sans-serif;text-align:center;color:#9a9382;}
.t3d-layer.stage:not(.has-model) .t3d-empty{display:flex;}
.t3d-empty b{font-size:15px;font-weight:700;color:#0b1e3b;}
.t3d-empty span{font-size:12px;}
.t3d-marquee{position:absolute;display:none;z-index:33;pointer-events:none;border:1px solid #2f6fed;
  background:rgba(47,111,237,.10);border-radius:2px;}
.t3d-layer.selecting .t3d-marquee{display:block;}
.t3d-ui{position:absolute;inset:0;z-index:30;pointer-events:none;font-family:Arial,Helvetica,sans-serif;color:#0b1e3b;}
.t3d-launch{position:absolute;right:18px;bottom:48px;pointer-events:auto;display:inline-flex;
  align-items:center;gap:7px;padding:9px 15px;border:0;border-radius:999px;background:#0b1e3b;color:#fff;
  font-size:12px;font-weight:700;letter-spacing:.02em;cursor:pointer;box-shadow:0 8px 22px rgba(11,30,59,.24);
  transition:.15s;}
.t3d-launch:hover{background:#16305a;transform:translateY(-1px);}
.t3d-launch:active{transform:translateY(0);}
.t3d-badge{width:6px;height:6px;border-radius:50%;background:#7fd1a8;}
.t3d-panel{position:absolute;right:18px;bottom:92px;width:238px;pointer-events:auto;display:none;
  background:rgba(255,253,247,.97);
  border:1px solid rgba(11,30,59,.08);border-radius:14px;padding:12px 12px 10px;
  box-shadow:0 14px 34px rgba(11,30,59,.10);font-size:12px;line-height:1.4;
  max-height:calc(100% - 150px);overflow-y:auto;overscroll-behavior:contain;}
.t3d-ui.open .t3d-panel{display:block;}
.t3d-head{display:flex;align-items:center;gap:7px;margin-bottom:6px;}
.t3d-dot{width:6px;height:6px;border-radius:50%;background:#2f9e6f;box-shadow:0 0 0 3px rgba(47,158,111,.14);flex:none;}
.t3d-title{font-weight:700;font-size:12px;letter-spacing:.02em;}
.t3d-sub{font-size:10.5px;color:#8b8778;margin:0 0 9px;}
.t3d-primary{width:100%;padding:8px 10px;border:0;border-radius:9px;background:#0b1e3b;color:#fff;
  font-weight:700;font-size:12px;cursor:pointer;transition:.15s;}
.t3d-primary:hover{background:#16305a;}
.t3d-primary:active{transform:scale(.985);}
.t3d-import{width:100%;margin-top:6px;padding:7px 10px;border:1px dashed #c9c2b2;border-radius:9px;
  background:#fffdf8;color:#4a5568;font-size:10.5px;font-weight:700;cursor:pointer;transition:.12s;}
.t3d-import:hover{border-color:#0b1e3b;color:#0b1e3b;background:#f6f8fc;}
.t3d-file-name{margin:6px 0 10px;font-size:10.5px;color:#a09b8d;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.t3d-file-name.on{color:#0b1e3b;font-weight:600;}
.t3d-saved{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:-5px 0 10px;
  padding:5px 8px;border:1px dashed #e6dfd0;border-radius:8px;font-size:10px;color:#a8a294;}
.t3d-saved.on{border-style:solid;border-color:#dbe6d8;background:#f6f9f2;color:#4a5568;}
.t3d-saved-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.t3d-saved button{flex:none;border:1px solid #e6dfd0;background:#fffdf8;border-radius:6px;padding:2px 7px;
  font-size:10px;color:#8b8778;cursor:pointer;transition:.12s;}
.t3d-saved button:hover:not(:disabled){border-color:#c0392b;color:#c0392b;}
.t3d-saved button:disabled{opacity:.35;cursor:not-allowed;}
.t3d-copy-prev{display:block;width:100%;margin:-4px 0 10px;padding:7px 10px;border:1px solid #dbe6d8;border-radius:9px;
  background:#f6f9f2;color:#2f6b3d;font-size:10.5px;font-weight:700;cursor:pointer;transition:.12s;}
.t3d-copy-prev:hover:not(:disabled){border-color:#2f6b3d;background:#eef5e9;}
.t3d-copy-prev:disabled{opacity:.4;cursor:not-allowed;}
.t3d-label{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:#a8a294;margin:0 0 6px;}
.t3d-move{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px;}
.t3d-move button{padding:7px 0;border:1px solid #ece6d9;border-radius:8px;background:#fffdf8;color:#0b1e3b;
  font-size:11px;font-weight:600;cursor:pointer;transition:.12s;}
.t3d-move button:hover{border-color:#b9c6d8;background:#f7f9fc;}
.t3d-move button:active{transform:scale(.95);background:#eef2f8;}
.t3d-align{width:100%;padding:7px 0;border:1px dashed #d8d1c0;border-radius:8px;background:transparent;
  color:#4a5568;font-size:11px;font-weight:700;cursor:pointer;margin-bottom:10px;transition:.12s;}
.t3d-align:hover{border-color:#0b1e3b;background:#f7f9fc;}
.t3d-rotate-label{display:flex;align-items:center;justify-content:space-between;margin:0 0 6px;
  font-size:10px;letter-spacing:.06em;color:#8b8574;}
.t3d-rotate-label b{font-size:10px;letter-spacing:0;color:#0b1e3b;}
.t3d-rotate{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin:0 0 9px;}
.t3d-rotate button{padding:6px 2px;border:1px solid #dce3ec;border-radius:7px;background:#f7f9fc;
  color:#33415c;font-size:10px;font-weight:700;cursor:pointer;transition:.12s;}
.t3d-rotate button:hover{border-color:#7e9abc;background:#edf3fa;}
.t3d-rotate button:active{transform:scale(.95);}
.t3d-views{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:7px;}
.t3d-views button{padding:6px 0;border:1px solid #ece6d9;border-radius:8px;background:#fffdf8;color:#0b1e3b;
  font-size:11px;font-weight:600;cursor:pointer;transition:.12s;}
.t3d-views button:hover{border-color:#b9c6d8;background:#f7f9fc;}
.t3d-views button.active{background:#0b1e3b;border-color:#0b1e3b;color:#fff;}
.t3d-lock{width:100%;padding:7px 0;border:1px solid #ece6d9;border-radius:8px;background:#fffdf8;color:#4a5568;
  font-size:11px;font-weight:700;cursor:pointer;margin-bottom:10px;transition:.12s;}
.t3d-lock:hover{border-color:#b9c6d8;}
.t3d-lock.active{background:#0b1e3b;border-color:#0b1e3b;color:#fff;}
.t3d-modes{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:7px;}
.t3d-modes button{padding:6px 0;border:1px solid #ece6d9;border-radius:8px;background:#fffdf8;color:#4a5568;
  font-size:11px;font-weight:700;cursor:pointer;transition:.12s;}
.t3d-modes button:hover{border-color:#b9c6d8;}
.t3d-modes button.active{background:#0b1e3b;border-color:#0b1e3b;color:#fff;}
.t3d-selection{display:none;align-items:center;justify-content:space-between;gap:6px;margin-bottom:8px;
  padding:6px 8px;background:#f1f5fb;border:1px solid #d6e2f4;border-radius:8px;font-size:10.5px;color:#4a5568;}
.t3d-selection.on{display:flex;}
.t3d-selection b{color:#0b1e3b;font-size:11px;}
.t3d-sel-actions{display:flex;gap:3px;flex-wrap:nowrap;}
.t3d-sel-actions button{border:1px solid #d6e2f4;background:#fff;border-radius:6px;padding:3px 5px;
  font-size:10px;font-weight:700;color:#4a5568;cursor:pointer;white-space:nowrap;}
.t3d-sel-actions button:hover{border-color:#0b1e3b;color:#0b1e3b;}
.t3d-sel-actions button[data-sel="group"]{border-color:#0b1e3b;background:#0b1e3b;color:#fff;}
.t3d-sel-actions button[data-sel="group"]:hover{background:#16294a;}
.t3d-sel-actions button[data-sel="ungroup"]{border-color:#0b1e3b;background:#fff;color:#0b1e3b;}
.t3d-sel-actions button[data-sel="ungroup"]:hover{background:#eef3fa;}
.t3d-color-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;}
.t3d-color{width:34px;height:24px;padding:0;border:1px solid #ece6d9;border-radius:6px;background:#fffdf8;cursor:pointer;}
.t3d-undo{width:100%;padding:6px 0;border:1px solid #ece6d9;border-radius:8px;background:#fffdf8;color:#8b8778;
  font-size:11px;font-weight:600;cursor:pointer;margin-bottom:9px;transition:.12s;}
.t3d-undo:hover:not(:disabled){border-color:#b9c6d8;color:#0b1e3b;}
.t3d-undo:disabled{opacity:.38;cursor:not-allowed;}
.t3d-tip{font-size:11px;line-height:1.55;color:#8b93a3;margin:-1px 0 8px;}
.t3d-tip b{color:#0b1e3b;font-weight:600;}
.t3d-stepbar{display:flex;align-items:center;justify-content:space-between;font-size:10.5px;color:#8b8778;
  background:#f7f5ee;border:1px solid #ece6d9;border-radius:8px;padding:6px 8px;margin-bottom:6px;}
.t3d-stepbar b{color:#0b1e3b;font-size:11px;}
.t3d-savrow{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;}
.t3d-savrow button{padding:6px 0;border:1px solid #ece6d9;border-radius:8px;background:#fffdf8;font-size:10.5px;
  font-weight:700;color:#4a5568;cursor:pointer;transition:.12s;}
.t3d-savrow button:hover{border-color:#b9c6d8;}
.t3d-savrow .save{background:#0b1e3b;border-color:#0b1e3b;color:#fff;}
.t3d-savrow .save:hover{background:#16305a;}
.t3d-archrow{margin-top:-4px;}
.t3d-archrow button{background:#fbf9f3;color:#6b7280;font-weight:600;}
.t3d-archrow button:hover{border-color:#c8b98f;color:#0b1e3b;}
.t3d-copypaste{margin-top:-2px;}
.t3d-copypaste button{background:#eef3fa;border-color:#d6e2f4;color:#0b1e3b;}
.t3d-copypaste button:hover{border-color:#0b1e3b;}
.t3d-note{font-size:10px;line-height:1.5;color:#a8a294;border-top:1px solid #f0ebdf;padding-top:7px;}
.t3d-note.err{color:#c0392b;}
.t3d-close{width:100%;margin-top:7px;padding:6px 0;border:0;border-radius:7px;background:#f4f1e8;
  color:#8b8778;font-size:10.5px;font-weight:600;cursor:pointer;display:none;}
.t3d-layer.has-model ~ .t3d-ui .t3d-close{display:block;}
.t3d-close:hover{background:#ece7da;color:#0b1e3b;}
.t3d-drop{position:absolute;inset:14px;border:2px dashed rgba(74,85,104,.35);border-radius:16px;
  background:rgba(250,248,242,.84);display:none;align-items:center;justify-content:center;
  font-size:13px;font-weight:700;color:#4a5568;pointer-events:none;z-index:31;}
.t3d-ui.dragging .t3d-drop{display:flex;}
.t3d-cam{display:grid;grid-template-columns:1fr auto auto;gap:6px;margin-bottom:10px;}
.t3d-cam select{width:100%;height:28px;padding:0 6px;border:1px solid #ece6d9;border-radius:8px;
  background:#fffdf8;color:#0b1e3b;font-size:11px;font-weight:600;cursor:pointer;outline:none;}
.t3d-cam button{padding:0 9px;border:1px solid #ece6d9;border-radius:8px;background:#fffdf8;
  color:#4a5568;font-size:11px;font-weight:700;cursor:pointer;transition:.12s;}
.t3d-cam button:hover{border-color:#b9c6d8;color:#0b1e3b;}
.t3d-hw3d{display:flex;align-items:center;gap:8px;margin-bottom:9px;padding:6px 8px;border:1px solid #ece6d9;border-radius:10px;background:#fbf8f1;}
.t3d-hw3d-canvas{width:90px;height:56px;flex:none;display:block;cursor:grab;touch-action:none;}
.t3d-hw3d-canvas:active{cursor:grabbing;}
.t3d-hw3d-side{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;}
.t3d-hw3d-side b{font-size:11px;color:#0b1e3b;letter-spacing:.4px;white-space:normal;line-height:1.35;}
.t3d-hw3d-side b span{font-size:9px;font-weight:400;color:#8b8574;letter-spacing:0;}
.t3d-hw-scale{display:flex;align-items:center;gap:3px;}
.t3d-hw-scale button{height:19px;padding:0;border:1px solid #ded7c7;border-radius:6px;background:#fffdf8;
  color:#6f6a5c;font-size:10px;font-weight:700;line-height:1;cursor:pointer;transition:.12s;}
.t3d-hw-scale button:hover{border-color:#b9c6d8;color:#0b1e3b;}
.t3d-ratio-dec,.t3d-ratio-inc{width:19px;flex:none;}
.t3d-ratio-val{flex:1;min-width:0;color:#0b1e3b !important;font-size:9.5px !important;}
.t3d-install{padding:4px 6px;border:1px solid #0b1e3b;border-radius:7px;background:#0b1e3b;color:#fff;
  font-size:10.5px;font-weight:700;cursor:pointer;transition:.12s;}
.t3d-install:hover{background:#16294a;}
.t3d-snapall{display:block;width:100%;margin:-2px 0 9px;padding:5px 6px;border:1px solid #cfd8e6;border-radius:8px;
  background:#fffdf8;color:#0b1e3b;font-size:10.5px;font-weight:700;cursor:pointer;transition:.12s;white-space:nowrap;}
.t3d-snapall:hover{border-color:#0b1e3b;background:#f2f6fc;}
.t3d-snapall:active{background:#e8eef8;}
.t3d-snapall:disabled{opacity:.4;cursor:not-allowed;}
.t3d-snap-toggle{position:relative;display:flex;align-items:center;justify-content:space-between;gap:8px;
  margin:-2px 0 6px;padding:5px 8px;border:1px solid #e6dfd0;border-radius:8px;background:#fffdf8;
  font-size:10.5px;font-weight:700;color:#6f6a5c;cursor:pointer;transition:.12s;user-select:none;}
.t3d-snap-toggle:hover{border-color:#b9c6d8;color:#0b1e3b;}
.t3d-snap-toggle input{position:absolute;opacity:0;width:0;height:0;pointer-events:none;}
.t3d-snap-toggle i{position:relative;flex:none;width:26px;height:15px;border-radius:999px;
  background:#d8d2c4;transition:background .15s;}
.t3d-snap-toggle i::after{content:'';position:absolute;top:2px;left:2px;width:11px;height:11px;
  border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(11,30,59,.25);transition:transform .15s;}
.t3d-snap-toggle input:checked + i{background:#2f6b3d;}
.t3d-snap-toggle input:checked + i::after{transform:translateX(11px);}
.t3d-hw-types{display:grid;grid-template-columns:repeat(2,1fr);gap:4px;margin:0 0 7px;}
.t3d-hw-types button{padding:5px 2px;border:1px solid #e2dbcc;border-radius:7px;background:#fffdf8;
  color:#6f6a5c;font-size:10px;font-weight:700;cursor:pointer;transition:.12s;white-space:nowrap;}
.t3d-hw-types button:hover{border-color:#b9c6d8;color:#0b1e3b;}
.t3d-hw-types button.active{background:#0b1e3b;border-color:#0b1e3b;color:#fff;}
.t3d-timeline{position:absolute;left:50%;bottom:4px;transform:translateX(-50%);display:none;align-items:center;gap:8px;
  width:min(700px,calc(100% - 32px));padding:6px 10px;background:rgba(255,253,248,.97);
  border:1px solid rgba(11,30,59,.10);border-radius:999px;box-shadow:0 8px 22px rgba(11,30,59,.10);
  pointer-events:auto;z-index:31;font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#4a5568;}
.t3d-layer.has-model ~ .t3d-ui .t3d-timeline{display:flex;}
.t3d-timeline button{border:1px solid #ece6d9;background:#fffdf8;color:#4a5568;border-radius:999px;
  padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;transition:.12s;white-space:nowrap;}
.t3d-timeline button:hover:not(:disabled){border-color:#b9c6d8;color:#0b1e3b;}
.t3d-timeline button:disabled{opacity:.35;cursor:not-allowed;}
.t3d-timeline .t3d-rec{color:#c0392b;border-color:#f0d3cf;}
.t3d-timeline .t3d-rec.on{background:#c0392b;border-color:#c0392b;color:#fff;}
.t3d-timeline .t3d-play.on{background:#0b1e3b;border-color:#0b1e3b;color:#fff;}
.t3d-timeline .t3d-key{color:#0b1e3b;border-color:#cdd9e8;background:#f4f8ff;}
.t3d-timeline .t3d-key:hover:not(:disabled){background:#0b1e3b;border-color:#0b1e3b;color:#fff;}
.t3d-timeline .t3d-key-del{color:#a4483c;border-color:#eedcd7;background:#fff8f6;}
.t3d-timeline .t3d-key-del:hover:not(:disabled){background:#c0392b;border-color:#c0392b;color:#fff;}
.t3d-timeline .t3d-video{color:#1d6b4f;border-color:#cfe7da;background:#f4fbf7;}
.t3d-timeline .t3d-video:hover:not(:disabled){background:#1d6b4f;border-color:#1d6b4f;color:#fff;}
.t3d-timeline .t3d-video.on{background:#1d6b4f;border-color:#1d6b4f;color:#fff;}
.t3d-timeline .t3d-seek{flex:1;min-width:70px;accent-color:#0b1e3b;height:16px;}
.t3d-seekwrap{position:relative;flex:1;min-width:70px;display:flex;align-items:center;}
.t3d-seekwrap .t3d-seek{width:100%;}
.t3d-keys{position:absolute;left:7px;right:7px;top:50%;height:0;pointer-events:none;}
.t3d-keys i{position:absolute;top:-3px;width:6px;height:6px;margin-left:-3px;border-radius:50%;
  background:#2f6fed;box-shadow:0 0 0 1.5px #fffdf8;}
.t3d-timeline .t3d-time{font-variant-numeric:tabular-nums;color:#8b8574;font-size:10.5px;white-space:nowrap;}
.canvas-wrap.t3d-has-model .part-tags{display:none!important;}
.canvas-wrap.t3d-has-model .interaction-hint,
.canvas-wrap.t3d-has-model .legend{display:none!important;}

/* ---------- 全站奶白统一 ---------- */
:root{--line:#ece6d9;--muted:#8b8574;background:#faf8f2;}
body{background:#faf8f2;}
header{background:#fffdf8!important;border-bottom:1px solid #ece6d9;}
/* 品牌图标换成棕榈树岛标，并整体放大 */
.brand-icon{width:74px!important;height:50px!important;border-radius:14px!important;border-color:#e0d6c4!important;background:#faf5ec;}
.brand-icon img{display:block;width:66px;height:auto;}
.brand strong{font-size:21px!important;letter-spacing:.1px;}
.brand small{font-size:11.5px!important;}
@media (max-width:760px){
  .brand-icon{width:56px!important;height:40px!important;border-radius:11px!important;}
  .brand-icon img{width:48px;}
  .brand strong{font-size:17px!important;}
}
.brand small{color:#a39c8a;}
.status{color:#a39c8a;}
.header-link{color:#0b1e3b;}
.assembly,.loading{background:#faf8f2;}
.spinner{border-color:#e6dfd0;border-top-color:#0b1e3b;}
.timeline,.stepbar,.sidebar,.selection{background:#fffdf8;border-color:#ece6d9;}
.view-switch{background:#fffdf8;border-color:#e8e1d2;}
.view-switch button{color:#6f6a5c;}
.view-switch button.active{background:#0b1e3b;color:#fff;}
.tool{background:rgba(255,253,248,.95);border-color:#e8e1d2;}
.step-card{background:#fffdf8;border-color:#ece6d9;}
.step-card.active{background:#0b1e3b;border-color:#0b1e3b;}
.secondary,.source-button,.source-button img,.branch button,.connection-hud,.ep-panel,.ep-part,dialog{background:#fffdf8;}
.part{background:#fbf8f1;border-color:#ece6d9;}
.hardware-card{background:#f7f3e9;border-color:#e6dfd0;}
.hardware-card.active{background:#f1ebdd;border-color:#d9cdb5;}
/* 硬件卡片去掉左侧小图标，只保留编号、规格和数量 */
.hardware-icon{display:none!important;}
.callout{background:#f7f2e6;border-color:#e2d7c1;color:#5f5744;}
.review-note{background:#fbf6ea;border-color:#eee3cf;color:#8c7a5c;}
/* 安装说明文字放大，方便老年读者：标题、正文、提示框、零件与五金字号统一加大 */
.sidebar .kicker{font-size:13px!important;letter-spacing:1.4px;margin-bottom:10px;}
.sidebar h2{font-size:32px!important;line-height:1.25;margin-bottom:16px;}
.sidebar .body{font-size:23px!important;line-height:1.65;margin-bottom:28px;}
.sidebar .section-heading{font-size:14px!important;letter-spacing:1.2px;margin-bottom:14px;}
.sidebar .part{font-size:18px!important;padding:10px 14px;}
.sidebar .part b{font-size:18px!important;margin-right:10px;}
.sidebar .hardware-list{display:flex;flex-direction:column;gap:10px;}
.sidebar .hardware-card{width:100%;box-sizing:border-box;flex-wrap:nowrap;padding:14px 16px;}
.sidebar .hardware-card .qty{white-space:nowrap;}
.sidebar .hardware-card strong{font-size:21px!important;}
.sidebar .hardware-card span.spec{font-size:16px!important;margin-top:6px;}
.sidebar .hardware-card .qty{font-size:18px!important;}
.sidebar .empty-hardware{font-size:18px!important;}
.sidebar .callout{font-size:23px!important;line-height:1.65;padding:16px 18px;}
.sidebar .notes,.sidebar .review-note{display:none!important;}
.sidebar .source-button img{height:300px!important;}
.sidebar .page-actions button{font-size:18px!important;}
.sidebar [data-editable]{border-radius:6px;cursor:text;transition:background .15s;}
.sidebar [data-editable]:hover{background:#f6f1e4;}
.sidebar [data-editable]:focus{outline:2px solid #d9cdb5;outline-offset:6px;background:#fffdf8;}
/* 底部播放条与步骤栏放大（老年读者）：仅桌面宽屏生效 */
@media (min-width:1051px){
  .timeline{height:96px;min-height:96px;gap:18px;padding:14px 25px;}
  .play-button{min-width:190px;padding:16px 22px;font-size:20px;}
  .replay{font-size:24px;padding:10px;}
  #narration{font-size:22px;padding:8px;}
  .timeline input{height:8px;}
  .phase-cell{min-width:290px;}
  .phase{font-size:18px;}
  .phase-en{font-size:14px;}
  .stepbar{height:148px;gap:14px;padding:14px 20px;}
  .jump{width:190px;padding-right:14px;}
  .jump label{font-size:13px;letter-spacing:.8px;}
  .jump select{font-size:18px;max-width:170px;}
  .step-card{width:220px;gap:12px;padding:14px;}
  .step-card .num{width:34px;height:34px;font-size:15px;}
  .step-card .step-name{font-size:16px;line-height:1.4;}
  .step-card small{font-size:12px;}
}
/* 步骤卡片不显示底部小字（MANUAL 页码） */
.step-card small{display:none!important;}
/* 手机端底部播放条与步骤卡片放大 */
@media (max-width:760px){
  .timeline{height:76px;min-height:76px;gap:10px;padding:10px 12px;}
  .play-button{min-width:140px;padding:13px 14px;font-size:16px;}
  .replay{font-size:20px;padding:8px;}
  .stepbar{height:auto;flex-wrap:wrap;gap:6px;padding:8px 12px 6px;}
  .jump{width:100%;display:flex;align-items:center;gap:10px;border-right:0;padding:0;}
  .jump label{display:none!important;}
  .jump select{flex:1;max-width:none;font-size:16px;}
  .steprail{flex:none;width:100%;scrollbar-width:none;}
  .step-card{width:150px;gap:6px;padding:8px;}
  .step-card .num{width:24px;height:24px;font-size:12px;}
  .step-card .step-name{font-size:14px;line-height:1.35;}
  .assembly{height:calc(24dvh + 160px);min-height:360px;}
  .stage-top{height:auto!important;min-height:0!important;padding:8px 14px 2px;gap:2px;}
  .stage-top h1{font-size:17px!important;margin-bottom:2px;max-width:100%;}
  .stage-top .meta{font-size:9px;}
  .stage-top .kicker{margin-bottom:3px;}
  .sidebar .body{font-size:26px!important;line-height:1.6;}
  .sidebar h2{font-size:26px!important;}
  .sidebar .section-heading{font-size:15px!important;}
  .sidebar .part{font-size:20px!important;}
  .sidebar .hardware-card strong{font-size:22px!important;}
  .sidebar .hardware-card span.spec{font-size:17px!important;}
  .sidebar .callout{font-size:26px!important;line-height:1.6;}
  .sidebar .source-button img{height:260px!important;}
}
.ep-btn{background:#f6f2e7;border-color:#e8e1d2;color:#5f594a;}
.ep-btn:hover{background:#efe9da;}
.ep-btn.active,.ep-btn.primary{background:#0b1e3b;border-color:#0b1e3b;color:#fff;}
.ep-x{background:#f1ebde;color:#6f6a5c;}
.joint-picker button{background:#f6f2e7;}
.pt-item{background:rgba(255,253,248,.97);}
.pt-item:before{background:#c9bda6;}
.pt-item .pt-dot{background:#b7ab95;}
.kicker{color:#8f8876;}
.stage-top .meta{color:#8b8574;}
.interaction-hint{color:#9a9382;}
.legend{color:#8b8574;}
.dot.gray{background:#b3aa96;}
.jump select{background:#fffdf8;border-color:#e0d8c6;color:#0b1e3b;}
/* 统一为模型控制界面：隐藏原 3D 查看器 / 编辑器的其它界面入口 */
.view-switch,
.view-tools,
#ep-open,
#ep-panel,
.part-tags,
#selection,
#connection-hud,
.interaction-hint,
.legend{display:none!important;}

/* 原页面左下角步骤卡：中间 3D 演示区里不再显示 */
#t1h-panel{display:none!important;}

/* 封装版：录制系统和模型控制默认隐藏，只有开发者开关打开时才显示 */
.t3d-ui.studio-off{display:none!important;}

/* 移动部件标识：跟随部件移动；步骤语音按钮 */
.t3d-ptags{position:absolute;inset:0;pointer-events:none;z-index:31;overflow:hidden;}
.t3d-ptag{position:absolute;left:0;top:0;padding:8px 15px;border-radius:999px;background:rgba(255,253,247,.96);
  border:1px solid #d9cfb8;color:#0b1e3b;font:700 15px/1.2 Arial,Helvetica,sans-serif;white-space:nowrap;
  box-shadow:0 4px 12px rgba(11,30,59,.12);will-change:transform;}
.t3d-ptag::after{content:'';position:absolute;left:50%;bottom:-5px;width:8px;height:8px;margin-left:-4px;
  background:#fffdf8;border-right:1px solid #d9cfb8;border-bottom:1px solid #d9cfb8;transform:rotate(45deg);}

`;

const UI_HTML = `
  <button class="t3d-launch"><span class="t3d-badge"></span><span class="t3d-launch-text">上传 3D 模型</span></button>
  <div class="t3d-panel">
    <div class="t3d-head"><span class="t3d-dot"></span><span class="t3d-title">3D 演示 · 模型上传</span></div>
    <div class="t3d-sub">在中间区域查看你自己的模型</div>
    <input type="file" class="t3d-file" accept=".glb,.gltf,.step,.stp,.bin,.png,.jpg,.jpeg" multiple hidden>
    <input type="file" class="t3d-archive-file" accept=".json,application/json" hidden>
    <button class="t3d-primary t3d-choose">选择文件（GLB / GLTF）</button>
    <button class="t3d-import" title="再导入一个模型叠加到当前步骤，可同时操作多个模型">＋ 导入多个模型（叠加）</button>
    <div class="t3d-file-name">未选择文件</div>
    <div class="t3d-saved">
      <span class="t3d-saved-text">本机未保存模型</span>
      <button class="t3d-saved-clear" disabled>清除</button>
    </div>
    <button class="t3d-copy-prev" title="把上一步的模型和全部编辑（删除 / 位移 / 旋转 / 上色 / 五金件 / 动画 / 视角）整段复制到本步">⧉ 复制上一步（模型 + 编辑）</button>

    <div class="t3d-label">五金包</div>
    <div class="t3d-hw-types">
      <button data-hw="aa">AA 六角螺栓</button>
      <button data-hw="bb">BB 自攻螺丝</button>
      <button data-hw="cc">CC 自攻螺丝</button>
      <button data-hw="dd" class="active">DD 自攻螺丝</button>
      <button data-hw="eef">EE 法兰螺栓</button>
      <button data-hw="ff">FF 法兰螺栓</button>
      <button data-hw="gg">GG 法兰螺栓</button>
      <button data-hw="hhw">HH 平垫片</button>
      <button data-hw="jj">JJ 平垫片</button>
      <button data-hw="kk">KK 六角螺母</button>
      <button data-hw="ll">LL 法兰螺栓</button>
      <button data-hw="mm">MM 防松螺母</button>
      <button data-hw="nn">NN 紧定螺钉</button>
      <button data-hw="pp">PP 钢钉</button>
      <button data-hw="qq">QQ 膨胀螺栓</button>
      <button data-hw="rr">RR 垫圈</button>
      <button data-hw="ss">SS 自攻螺丝</button>
      <button data-hw="z1">Z1 开口扳手</button>
      <button data-hw="z2">Z2 开口扳手</button>
      <button data-hw="z3">Z3 开口扳手</button>
      <button data-hw="z4">Z4 内六角扳手</button>
      <button data-hw="short">短木螺丝</button>
      <button data-hw="long">长木螺丝</button>
      <button data-hw="tnut">四爪螺母</button>
      <button data-hw="hk">挂钩</button>
    </div>
    <div class="t3d-hw3d">
      <canvas class="t3d-hw3d-canvas"></canvas>
      <div class="t3d-hw3d-side">
        <b class="t3d-hw-name">DD 自攻螺丝 <span>ST4.8 × 30 mm</span></b>
        <div class="t3d-hw-scale">
          <button class="t3d-ratio-dec" title="缩小">−</button>
          <button class="t3d-ratio-val" title="所有步骤的五金件统一使用这个比例；点击复位 40%">40%</button>
          <button class="t3d-ratio-inc" title="放大">＋</button>
        </div>
        <button class="t3d-install">手动安装</button>
      </div>
    </div>
    <label class="t3d-snap-toggle" title="打开：五金件靠近孔口自动对中、对轴；关闭：可以自由摆放，拖动 / 安装都不再自动跳到孔位">
      <span>孔位吸附</span>
      <input type="checkbox" class="t3d-snap-enabled" checked>
      <i></i>
    </label>
    <button class="t3d-snapall" title="把本步所有五金件吸到最近的孔位（同类型的会自动分开到不同的孔）">⌖ 全部吸附到最近孔位</button>

    <div class="t3d-label">位置微调</div>
    <div class="t3d-move">
      <button data-axis="y" data-dir="1">▲ 上</button>
      <button data-axis="y" data-dir="-1">▼ 下</button>
      <button data-axis="z" data-dir="-1">↑ 前</button>
      <button data-axis="x" data-dir="-1">◀ 左</button>
      <button data-axis="x" data-dir="1">▶ 右</button>
      <button data-axis="z" data-dir="1">↓ 后</button>
    </div>
    <button class="t3d-align">⌖ 一键对齐（居中 + 贴地）</button>
    <div class="t3d-rotate-label"><span>轴约束旋转</span><b>25° / 次</b></div>
    <div class="t3d-rotate">
      <button data-axis="x" data-dir="-1" title="绕 X 轴负向旋转 25°">X −25°</button>
      <button data-axis="x" data-dir="1" title="绕 X 轴正向旋转 25°">X +25°</button>
      <button data-axis="y" data-dir="-1" title="绕 Y 轴负向旋转 25°">Y −25°</button>
      <button data-axis="y" data-dir="1" title="绕 Y 轴正向旋转 25°">Y +25°</button>
      <button data-axis="z" data-dir="-1" title="绕 Z 轴负向旋转 25°">Z −25°</button>
      <button data-axis="z" data-dir="1" title="绕 Z 轴正向旋转 25°">Z +25°</button>
    </div>

    <div class="t3d-label">视角</div>
    <div class="t3d-views">
      <button data-view="front">正视</button>
      <button data-view="back">后视</button>
      <button data-view="left">左视</button>
      <button data-view="right">右视</button>
      <button data-view="top">顶视</button>
      <button data-view="bottom">仰视</button>
      <button data-view="iso">等轴</button>
      <button data-view="isoBottom">仰等轴</button>
    </div>
    <button class="t3d-lock">🔓 锁定视角</button>

    <div class="t3d-label">摄影机</div>
    <div class="t3d-cam">
      <select class="t3d-cam-list"><option value="-1">自由视角</option></select>
      <button class="t3d-cam-add" title="以当前视角新建摄影机">＋新建</button>
      <button class="t3d-cam-del" title="删除当前摄影机">删</button>
    </div>

    <div class="t3d-label">选择方式</div>
    <div class="t3d-modes">
      <button data-mode="move" class="active">✥ 移动</button>
      <button data-mode="rotate">⟳ 旋转</button>
      <button data-mode="paint">🎨 上色</button>
      <button data-mode="delete">🗑 删除</button>
      <button data-mode="select">▣ 框选</button>
    </div>

    <div class="t3d-tip"><b>Alt + 拖拽箭头</b> = 复制一份（原件留在原位）；<b>Ctrl+Z</b> 撤销</div>

    <div class="t3d-selection">
      <span>已选 <b class="t3d-sel-count">0</b> 个</span>
      <span class="t3d-sel-actions">
        <button data-sel="group" title="把选中的部件打成一个组，之后整组移动">打组</button>
        <button data-sel="ungroup" title="解散选中部件所在的组，恢复成独立部件">解组</button>
        <button data-sel="paint">上色</button>
        <button data-sel="delete">删除</button>
        <button data-sel="clear">取消</button>
      </span>
    </div>

    <div class="t3d-color-row"><span class="t3d-label" style="margin:0">颜色</span><input type="color" class="t3d-color" value="#c0392b"></div>
    <button class="t3d-undo" disabled>↶ 撤销删除</button>

    <div class="t3d-label">当前步骤</div>
    <div class="t3d-stepbar">
      <span>编辑范围：<b class="t3d-step-name">总览</b></span>
      <span class="t3d-step-count">已删 0</span>
    </div>
    <div class="t3d-savrow t3d-copypaste">
      <button class="t3d-copy-step" title="把本步的模型和全部编辑（删除 / 位移 / 旋转 / 上色 / 五金件 / 动画 / 视角）复制一份，切到别的步骤后点「粘贴本步」">⧉ 复制本步</button>
      <button class="t3d-paste-step" title="先在一个步骤点「复制本步」，再切到这里粘贴（会覆盖本步原有模型）">📋 粘贴本步</button>
    </div>
    <div class="t3d-savrow">
      <button class="save t3d-save">💾 保存本步</button>
      <button class="t3d-reset">清除本步</button>
    </div>
    <div class="t3d-savrow t3d-archrow">
      <button class="t3d-export" title="把本页所有步骤的模型、编辑和视角打包成一个文件，换浏览器 / 换电脑都能还原">⬇ 导出存档</button>
      <button class="t3d-import-archive" title="选择之前导出的存档文件，还原模型、编辑和视角">⬆ 导入存档</button>
    </div>

    <div class="t3d-note">支持 .glb / .gltf；上传后自动保存到本机，下次打开会自动恢复。换浏览器或换电脑时，用下面的「导出存档 / 导入存档」搬运。</div>
  </div>
  <div class="t3d-drop">松手上传模型</div>
  <div class="t3d-timeline">
    <button class="t3d-rec">● 录制</button>
    <button class="t3d-key" title="把当前部件位置和视角保存为关键帧">＋ 保存帧</button>
    <button class="t3d-video" title="把本步保存的帧动画同步到页面下方的 Play assembly 按钮">🎬 视频保存</button>
    <button class="t3d-key-del" title="删除当前时间附近的已保存帧，其它帧不变" disabled>🗑 删帧</button>
    <button class="t3d-play" disabled>▶ 播放</button>
    <span class="t3d-seekwrap">
      <input type="range" class="t3d-seek" min="0" max="8" step="0.05" value="0">
      <span class="t3d-keys"></span>
    </span>
    <span class="t3d-time">0.0 / 8.0s</span>
    <button class="t3d-anim-clear" disabled>清除</button>
  </div>
`;

let wrap, layer, ui, canvas, fileNameEl, noteEl, colorEl, marqueeEl;
let scene, camera, renderer, controls, transform, model, grid, ground, dirLight;
let moveStep = 0.1;
let rafId = 0;
let downPoint = null;
let marqueeStart = null;
let clickMode = 'move';
let viewLocked = false;
let altHeld = false;        // Alt 按住 = 拖拽复制
let clonePlan = null;       // 本次拖拽开始前的部件状态（用于复制）

let stepKey = 'overview';
let modelKey = '';
let meshIdSeq = 0;
let fileMode = 'replace';   // replace = 换成主模型；append = 叠加导入
const stepEdits = new Map();  // stepKey -> Set(meshId) 已删除
const stepUndo = new Map();   // stepKey -> Array<Array<meshId>>
const stepHistory = new Map(); // stepKey -> 操作历史（删除 / 移动），供 Ctrl+Z 撤回
let dragStart = null;
let groupPivot = null;   // 多选/整组移动用的临时支点
let multiDrag = null;    // 多选拖动时各部件起点
const stepMoves = new Map();  // stepKey -> Map(meshId -> [x,y,z])
const stepRotations = new Map(); // stepKey -> Map(meshId -> quaternion [x,y,z,w])
const stepPaints = new Map();    // stepKey -> Map(meshId -> '#rrggbb') 上色，播放/刷新后保持
const stepGroups = new Map(); // stepKey -> [{ id, name, ids:[meshId] }]
let groupSeq = 1;
const stepAnim = new Map();   // stepKey -> { duration, keys: [...] }
const stepVideos = new Map();  // stepKey -> true：已把本步动画同步到页面下方「Play assembly」按钮
const stepRatios = new Map();  // stepKey -> 旧版整步比例（兼容旧存档：未单独记过的类型沿用它）
const stepTypeRatios = new Map(); // stepKey -> Map(五金件类型 -> 比例)，各类型各自独立
const stepViews = new Map();   // stepKey -> { p, t, up }：本步的相机视角，明天打开还是这个界面
let viewTimer = 0;
let viewReady = false;         // 载入过程中不把临时视角写回去
const selected = new Set();
const meshById = new Map();

let cameras = [];
let camSeq = 0;
let activeCam = -1;
let camRigRoot = null;      // 场景里的摄影机实体（类似 3ds Max 的摄影机对象）
const keysHeld = new Set();

const ANIM_MAX = 8;
let playing = false;
let playTime = 0;
let recActive = false;
let recTime = 0;
let lastKeyAt = 0;
let lastTick = 0;

let savedRecord = null;   // 本机保存的模型记录（IndexedDB）
let pendingResetNote = false;  // 刚换了新主模型、清掉了旧编辑，保存完成时提示一次
let savedTimer = 0;
let restoreTried = false;

const DB_NAME = 't3d-models';
const DB_STORE = 'models';
let dbPromise = null;

/* ---------------- 基础 ---------------- */

function studioEnabled() {
  try {
    const q = new URLSearchParams(location.search).get('studio');
    if (q === '1') localStorage.setItem('t3d-studio', '1');
    if (q === '0') localStorage.removeItem('t3d-studio');
    return localStorage.getItem('t3d-studio') === '1';
  } catch (_) { return false; }
}

function injectStyle() {
  if (document.getElementById('t3d-style')) return;
  const style = document.createElement('style');
  style.id = 't3d-style';
  style.textContent = CSS;
  document.head.appendChild(style);
}

function mount() {
  const host = document.querySelector('.canvas-wrap');
  if (!host) return false;
  if (host === wrap && layer && ui && host.contains(layer) && host.contains(ui)) return true;

  wrap = host;

  // 复用已有节点：canvas 一旦被渲染器绑定，就不能换新的
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 't3d-layer stage';
    layer.innerHTML = `<canvas class="t3d-canvas"></canvas><div class="t3d-marquee"></div>
      <div class="t3d-empty"><b>本步还没有模型</b><span>点右下角「上传 3D 模型」添加本步的 .glb / .gltf</span></div>`;
    canvas = layer.querySelector('.t3d-canvas');
    marqueeEl = layer.querySelector('.t3d-marquee');
  } else {
    layer.classList.add('stage');
  }

  if (!ui) {
    ui = document.createElement('div');
    ui.className = 't3d-ui';
    ui.innerHTML = UI_HTML;
    ui.classList.toggle('studio-off', !studioEnabled());
    fileNameEl = ui.querySelector('.t3d-file-name');
    noteEl = ui.querySelector('.t3d-note');
    colorEl = ui.querySelector('.t3d-color');
    bind();
  }

  host.appendChild(layer);
  host.appendChild(ui);

  // 统一界面：中间演示区始终是模型控制的奶白舞台（没有模型时显示空网格）
  if (!renderer) ensureScene();
  if (scene && !grid) buildGround(2.2);
  if (!model) resetStageView();
  resize();

  initScrewPreview(ui.querySelector('.t3d-hw3d-canvas'));
  updateRatioUI();
  syncHwTypeUI();
  syncSnapUI();

  updateStepUI();
  updateSavedUI();
  readStepClip().then(syncClipUI);
  updateTimelineUI();
  if (renderer) resize();
  return true;
}

function bind() {
  const fileInput = ui.querySelector('.t3d-file');
  const launchBtn = ui.querySelector('.t3d-launch');

  launchBtn.addEventListener('click', () => {
    // 模型已加载但被「恢复原视图」收起时，点按钮直接重新显示
    if (model && !layer.classList.contains('has-model')) {
      layer.classList.add('has-model');
      wrap.classList.add('t3d-has-model');
      ui.querySelector('.t3d-launch-text').textContent = '模型控制';
      resize();
      if (!rafId) loop();
    }
    ui.classList.toggle('open');
    if (ui.classList.contains('open')) renderHwPreview();
  });

  ui.querySelector('.t3d-choose').addEventListener('click', () => { fileMode = 'replace'; fileInput.click(); });
  ui.querySelector('.t3d-import').addEventListener('click', () => { fileMode = 'append'; fileInput.click(); });
  fileInput.addEventListener('change', (e) => {
    const picked = Array.from(e.target.files);
    const mode = fileMode;
    try { e.target.value = ''; } catch (_) {}
    handleFiles(picked, mode);
  });
  ui.querySelector('.t3d-close')?.addEventListener('click', closeModel);
  ui.querySelector('.t3d-saved-clear').addEventListener('click', clearSavedModel);
  ui.querySelector('.t3d-copy-prev').addEventListener('click', () => { copyPreviousStep(); });
  ui.querySelector('.t3d-copy-step').addEventListener('click', () => { copyCurrentStep(); });
  ui.querySelector('.t3d-paste-step').addEventListener('click', () => { pasteCurrentStep(); });
  ui.querySelector('.t3d-install').addEventListener('click', installScrew);
  ui.querySelector('.t3d-snapall').addEventListener('click', () => {
    if (!model) { setNote('先上传模型，再把五金件装进去。', true); return; }
    const n = snapAllHardware();
    if (n) setNote(`已把 ${n} 个五金件吸到最近的孔位（同类型自动分开到不同的孔），已存到当前步骤，Ctrl+Z 可撤销。`);
  });
  ui.querySelector('.t3d-snap-enabled').addEventListener('change', (e) => setSnapEnabled(e.target.checked));
  ui.querySelectorAll('.t3d-hw-types button').forEach((btn) => {
    btn.addEventListener('click', () => setScrewType(btn.dataset.hw));
  });
  ui.querySelector('.t3d-ratio-dec').addEventListener('click', () => setScrewRatio(screwRatio - RATIO_STEP));
  ui.querySelector('.t3d-ratio-inc').addEventListener('click', () => setScrewRatio(screwRatio + RATIO_STEP));
  ui.querySelector('.t3d-ratio-val').addEventListener('click', () => setScrewRatio(DEFAULT_SCREW_RATIO));

  ui.querySelector('.t3d-cam-add').addEventListener('click', addCamera);
  ui.querySelector('.t3d-cam-del').addEventListener('click', deleteCamera);
  ui.querySelector('.t3d-cam-list').addEventListener('change', (e) => {
    const i = Number(e.target.value);
    if (i >= 0 && cameras[i]) applyCamera(i);
    else { activeCam = -1; syncCamRigs(); setNote('已切到自由视角：场景里的摄影机可以点选。'); }
  });

  ui.querySelector('.t3d-rec').addEventListener('click', toggleRecording);
  ui.querySelector('.t3d-key').addEventListener('click', saveKeyframe);
  ui.querySelector('.t3d-video').addEventListener('click', syncVideoToPlay);
  ui.querySelector('.t3d-key-del').addEventListener('click', deleteKeyframe);
  ui.querySelector('.t3d-play').addEventListener('click', togglePlayback);
  ui.querySelector('.t3d-anim-clear').addEventListener('click', clearAnimation);
  ui.querySelector('.t3d-seek').addEventListener('input', (e) => seekTo(Number(e.target.value)));

  ui.querySelectorAll('.t3d-move button').forEach((btn) => {
    btn.addEventListener('click', () => moveModel(btn.dataset.axis, Number(btn.dataset.dir)));
  });
  ui.querySelectorAll('.t3d-rotate button').forEach((btn) => {
    btn.addEventListener('click', () => rotateSelectionStep(btn.dataset.axis, Number(btn.dataset.dir)));
  });
  ui.querySelector('.t3d-align').addEventListener('click', alignModel);
  ui.querySelector('.t3d-undo').addEventListener('click', undoDelete);
  ui.querySelector('.t3d-lock').addEventListener('click', toggleViewLock);
  ui.querySelector('.t3d-save').addEventListener('click', () => {
    // 连当前视角一起存：明天打开还是这个界面
    if (viewReady && model) stepViews.set(stepKey, currentView());
    saveEdits(false);
  });
  ui.querySelector('.t3d-export').addEventListener('click', exportArchive);
  const archiveInput = ui.querySelector('.t3d-archive-file');
  ui.querySelector('.t3d-import-archive').addEventListener('click', () => archiveInput.click());
  archiveInput.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    try { e.target.value = ''; } catch (_) {}
    if (f) importArchiveFile(f);
  });
  ui.querySelector('.t3d-reset').addEventListener('click', resetStep);

  ui.querySelectorAll('.t3d-views button').forEach((btn) => {
    btn.addEventListener('click', () => {
      setView(btn.dataset.view);
      ui.querySelectorAll('.t3d-views button').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  ui.querySelectorAll('.t3d-modes button').forEach((btn) => {
    btn.addEventListener('click', () => {
      clickMode = btn.dataset.mode;
      ui.querySelectorAll('.t3d-modes button').forEach((b) => b.classList.toggle('active', b === btn));
      if (clickMode === 'move' || clickMode === 'rotate') {
        if (transform && model) {
          setTransformMode(clickMode === 'rotate' ? 'rotate' : 'translate');
          transform.enabled = true;
          transform.visible = true;
          attachSelection();
        }
        setNote(clickMode === 'rotate'
          ? `旋转模式：拖动 X/Y/Z 轴环，每格吸附 ${currentRotateStep() === SCREW_ROTATE_STEP ? 45 : 25}°；Alt+拖拽 = 复制一个再旋转。`
          : (selected.size
            ? `移动模式：已保留选中的 ${selected.size} 个部件，拖动箭头整体移动；Alt+拖拽 = 复制；Shift+拖拽可重新框选。`
            : '移动模式：点选部件拖动箭头；Alt+拖拽 = 复制并移动；Shift+拖拽框选多个后可整体拖。'));
        return;
      }
      clearSelection();
      if (transform) {
        transform.enabled = false;
        transform.detach();
        transform.visible = false;
      }
      setNote(
        clickMode === 'delete' ? '删除模式：点击部件即删除（只影响当前步骤）。'
          : clickMode === 'select' ? '框选模式：在模型上拖出矩形，可批量上色、删除或打组。'
          : '上色模式：点击部件应用当前颜色。'
      );
    });
  });

  ui.querySelectorAll('.t3d-sel-actions button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.sel === 'clear') {
        clearSelection();
        if (transform && (clickMode === 'move' || clickMode === 'rotate') && model) attachSelection();
        setNote('已取消选择。');
      } else if (btn.dataset.sel === 'paint') {
        const list = [...selected];
        list.forEach((m) => paintObject(m, true));
        clearSelection();
        setNote(`已给 ${list.length} 个部件上色。`);
      } else if (btn.dataset.sel === 'group') {
        makeGroupFromSelection();
      } else if (btn.dataset.sel === 'ungroup') {
        ungroupSelection();
      } else {
        deleteMeshes([...selected]);
      }
    });
  });

  // 拖拽上传
  ['dragenter', 'dragover'].forEach((type) =>
    ui.addEventListener(type, (e) => {
      e.preventDefault();
      ui.classList.add('dragging');
    })
  );
  ['dragleave', 'dragend'].forEach((type) =>
    ui.addEventListener(type, () => ui.classList.remove('dragging'))
  );
  ui.addEventListener('drop', (e) => {
    e.preventDefault();
    ui.classList.remove('dragging');
    handleFiles(Array.from(e.dataTransfer.files || []));
  });
  // 整个演示区都能拖进来：glb 直接载入，存档 json 直接导入
  if (wrap) {
    wrap.addEventListener('dragover', (e) => e.preventDefault());
    wrap.addEventListener('drop', (e) => {
      e.preventDefault();
      handleFiles(Array.from(e.dataTransfer.files || []));
    });
  }

  // 指针：点击 / 框选
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.altKey) altHeld = true;
    downPoint = { x: e.clientX, y: e.clientY };
    if ((clickMode === 'select' || ((clickMode === 'move' || clickMode === 'rotate') && e.shiftKey)) && model) {
      const r = canvas.getBoundingClientRect();
      marqueeStart = { x: e.clientX - r.left, y: e.clientY - r.top };
      controls.enabled = false;
      layer.classList.add('selecting');
      updateMarquee(marqueeStart.x, marqueeStart.y, 0, 0);
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!marqueeStart) return;
    const r = canvas.getBoundingClientRect();
    updateMarquee(marqueeStart.x, marqueeStart.y, e.clientX - r.left - marqueeStart.x, e.clientY - r.top - marqueeStart.y);
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!downPoint) return;
    const moved = Math.hypot(e.clientX - downPoint.x, e.clientY - downPoint.y);

    if (marqueeStart) {
      const r = canvas.getBoundingClientRect();
      const start = marqueeStart;
      const end = { x: e.clientX - r.left, y: e.clientY - r.top };
      marqueeStart = null;
      layer.classList.remove('selecting');
      controls.enabled = true;
      downPoint = null;
      if (moved >= 5) {
        selectInRect(start.x, start.y, end.x, end.y);
        if ((clickMode === 'move' || clickMode === 'rotate') && transform && model) {
          attachSelection();
          if (selected.size) setNote(`框选到 ${selected.size} 个部件，已可直接拖箭头整体移动。`);
        }
      } else toggleSelectAt(e);
      return;
    }

    downPoint = null;
    if (moved >= 5) return;
    if (transform && (transform.dragging || transform.axis)) return;

    // 点场景里的摄影机实体 → 调用该摄影机（和 3ds Max 一样点摄影机切视角）
    if (!playing && !recActive) {
      const rigIndex = pickCamRig(e);
      if (rigIndex >= 0) {
        applyCamera(rigIndex);
        if (ui) ui.querySelector('.t3d-cam-list').value = String(rigIndex);
        return;
      }
    }

    if (clickMode === 'select') { toggleSelectAt(e); return; }
    if (clickMode === 'move' || clickMode === 'rotate') { pickForMove(e); return; }
    const obj = pickAt(e);
    if (!obj) return;
    if (clickMode === 'delete') deleteMeshes([obj]);
    else paintObject(obj);
  });

  window.addEventListener('resize', resize);
}

function setNote(text, isError) {
  noteEl.textContent = text;
  noteEl.classList.toggle('err', Boolean(isError));
}

/* ---------------- 步骤与保存 ---------------- */

function readStepKey() {
  const m = location.search.match(/[?&]step=(\d+)/);
  return m ? 'step' + m[1] : 'overview';
}

function stepLabel(key) {
  return key === 'overview' ? '总览' : '第 ' + key.replace('step', '') + ' 步';
}

function storeKey() {
  return 't3d-edits:' + location.pathname + ':' + modelKey;
}

/* ---------------- 本机模型存储（IndexedDB） ---------------- */

// 每个步骤各自保存一份模型，互不关联
function modelStoreKey(key) {
  return location.pathname + '::' + (key || stepKey);
}

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('no-indexeddb')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('idb-open-failed'));
  });
  return dbPromise;
}

async function dbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const req = tx.objectStore(DB_STORE).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function dbPut(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(value, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function dbDel(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

function updateSavedUI() {
  if (!ui) return;
  const box = ui.querySelector('.t3d-saved');
  const text = ui.querySelector('.t3d-saved-text');
  const btn = ui.querySelector('.t3d-saved-clear');
  if (!box) return;
  const on = Boolean(savedRecord);
  const count = modelCount();
  box.classList.toggle('on', on);
  text.textContent = on
    ? `${stepLabel(stepKey)}已存本机：${savedRecord.name}${count > 1 ? ` +${count - 1}` : ''} · ${(savedRecord.size / 1048576).toFixed(1)} MB`
    : `${stepLabel(stepKey)}未保存模型（上传后自动保存）`;
  btn.disabled = !on;
}

// 当前步骤里有几个模型（主模型 + 叠加导入的）
function modelCount() {
  if (!savedRecord) return model ? 1 : 0;
  return Array.isArray(savedRecord.models) && savedRecord.models.length ? savedRecord.models.length : 1;
}

function modelFileMeta(files) {
  return files.map((f) => ({ name: f.name, type: f.type || '', blob: f }));
}

function refreshModelLabel() {
  if (!fileNameEl || !savedRecord) return;
  const count = modelCount();
  const mb = (savedRecord.size / 1048576).toFixed(1);
  fileNameEl.textContent = count > 1 ? `${savedRecord.name} +${count - 1} 个模型 · ${mb} MB` : `${savedRecord.name} · ${mb} MB`;
  fileNameEl.classList.add('on');
}

function currentTransform() {
  if (!model) return null;
  return { p: model.position.toArray(), q: model.quaternion.toArray() };
}

function scheduleTransformSave() {
  if (!savedRecord || !model) return;
  if (savedTimer) clearTimeout(savedTimer);
  savedTimer = setTimeout(() => {
    savedTimer = 0;
    if (!savedRecord || !model) return;
    savedRecord.tf = currentTransform();
    savedRecord.savedAt = Date.now();
    dbPut(modelStoreKey(), savedRecord).catch(() => {});
  }, 400);
}

function persistModel(files, name) {
  const meta = modelFileMeta(files);
  const rec = {
    name,
    size: files.reduce((a, f) => a + (f.size || 0), 0),
    savedAt: Date.now(),
    files: meta,
    models: [{ name, files: meta }],
    tf: currentTransform(),
  };
  savedRecord = rec;
  updateSavedUI();
  const wasReset = pendingResetNote;
  pendingResetNote = false;
  dbPut(modelStoreKey(), rec)
    .then(() => setNote(`已加载并保存到本机（${stepLabel(stepKey)} · ${name}）。切到其它步骤不会影响本步模型。` +
      (wasReset ? ' 本步原来的删除 / 位移 / 动画已清空（它们是按旧模型的部件编号记的，留着会把新模型整片隐藏）。' : '')))
    .catch(() => setNote('模型已加载，但保存到本机失败（浏览器存储空间可能不足）。', true));
}

// 叠加导入的模型：追加到同一步骤的存档里，下次打开一起恢复
function addModelToRecord(name, files) {
  if (!savedRecord) { persistModel(files, name); return; }
  if (!Array.isArray(savedRecord.models) || !savedRecord.models.length) {
    savedRecord.models = [{ name: savedRecord.name, files: savedRecord.files || [] }];
  }
  savedRecord.models.push({ name, files: modelFileMeta(files) });
  savedRecord.size = (savedRecord.size || 0) + files.reduce((a, f) => a + (f.size || 0), 0);
  savedRecord.savedAt = Date.now();
  updateSavedUI();
  refreshModelLabel();
  dbPut(modelStoreKey(), savedRecord).catch(() => {
    setNote('叠加的模型已载入，但保存到本机失败（浏览器存储空间可能不足）。', true);
  });
}

function extraModelsOf(rec) {
  if (!rec || !Array.isArray(rec.models) || rec.models.length < 2) return [];
  return rec.models.slice(1).filter((m) => m && Array.isArray(m.files) && m.files.length);
}

async function clearSavedModel() {
  try { await dbDel(modelStoreKey()); } catch (_) {}
  markManifestDone(stepKey);
  savedRecord = null;
  updateSavedUI();
  setNote(`已清除${stepLabel(stepKey)}在本机保存的模型。当前画面仍保留，重新打开页面后不再自动加载。`);
}

async function restoreSavedModel() {
  if (restoreTried) return;
  restoreTried = true;
  stepKey = readStepKey();
  const key = stepKey;
  let rec = null;
  try { rec = await dbGet(modelStoreKey(key)); } catch (_) { return; }
  if (!rec) {
    // 旧版只保存了一个模型：迁移到当前步骤，避免升级后模型丢失
    try {
      const legacy = await dbGet(location.pathname);
      if (legacy && Array.isArray(legacy.files) && legacy.files.length) {
        rec = legacy;
        await dbPut(modelStoreKey(key), legacy);
        await dbDel(location.pathname);
      }
    } catch (_) {}
  }
  if (!rec) {
    // 首次访问：只下载当前步骤的模型文件
    try { rec = await fetchManifestStep(key); }
    catch (e) {
      if (stepKey === key) setNote('模型下载失败：' + (e && e.message ? e.message : e) + '。请检查网络后刷新重试。', true);
    }
  }
  if (stepKey !== key) return;
  if (!rec || !Array.isArray(rec.files) || !rec.files.length || model) {
    updateSavedUI();
    updateStepUI();
    return;
  }

  savedRecord = rec;
  updateSavedUI();
  const files = rec.files
    .filter((f) => f && f.blob)
    .map((f) => new File([f.blob], f.name, { type: f.type || '' }));
  if (!files.length) return;
  loadFiles(files, { restore: true, tf: rec.tf, extras: extraModelsOf(rec) });
}

// 后台预取下一步的模型文件，切换步骤时直接从浏览器缓存读取
function prefetchNextStep() {
  const n = Number(String(stepKey).replace('step', ''));
  if (!(n >= 1)) return;
  loadManifest().then((m) => {
    const s = m && m.steps && m.steps['step' + (n + 1)];
    if (!s) return;
    (s.files || []).forEach((rel) => {
      fetch(new URL(rel, location.href), { cache: 'force-cache' }).catch(() => {});
    });
  }).catch(() => {});
}

/* ---------------- 复制上一步：模型 + 全部编辑 ---------------- */

// 编辑是按「模型名 + 步骤」分桶存的：把上一步那一桶整段复制到本步
function copyStepEdits(modelName, fromKey, toKey) {
  const key = 't3d-edits:' + location.pathname + ':' + modelName;
  let data = null;
  try { data = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) {}
  if (!data || typeof data !== 'object') return 0;
  let n = 0;
  ['deleted', 'moves', 'rotations', 'paints', 'anim', 'video', 'ratios', 'typeRatios', 'screws', 'groups', 'dupes', 'views'].forEach((b) => {
    const src = data[b] && data[b][fromKey];
    if (src === undefined) { if (data[b]) delete data[b][toKey]; return; }
    data[b] = data[b] || {};
    try { data[b][toKey] = JSON.parse(JSON.stringify(src)); } catch (_) { return; }
    n++;
  });
  try { localStorage.setItem(key, JSON.stringify(data)); } catch (_) {}
  return n;
}

// 把第 N-1 步的模型和编辑整段搬到本步（第 N 步），复制完重新载入
async function copyPreviousStep() {
  const n = Number(String(stepKey).replace('step', ''));
  if (!Number.isFinite(n) || n <= 1) {
    setNote('第 1 步没有上一步可复制。', true);
    return false;
  }
  const prevKey = 'step' + (n - 1);
  let prev = null;
  try { prev = await dbGet(modelStoreKey(prevKey)); } catch (_) {}
  if (!prev || !Array.isArray(prev.files) || !prev.files.length) {
    setNote(`${stepLabel(prevKey)}还没有保存模型，先在那一步放好模型再复制。`, true);
    return false;
  }
  if (savedRecord && !window.confirm(`本步已经有模型了，用${stepLabel(prevKey)}的模型和编辑覆盖吗？`)) return false;

  // 模型文件：blob 直接沿用（dbPut 会自己深拷贝一份）
  const copyFiles = (list) => (list || []).filter((f) => f && f.blob)
    .map((f) => ({ name: f.name, type: f.type || '', blob: f.blob }));
  const files = copyFiles(prev.files);
  if (!files.length) {
    setNote(`${stepLabel(prevKey)}保存的模型数据不完整，复制不了。`, true);
    return false;
  }
  const list = Array.isArray(prev.models) && prev.models.length ? prev.models : [{ name: prev.name, files: prev.files }];
  const models = list.map((m) => ({ name: m.name || prev.name, files: copyFiles(m.files) })).filter((m) => m.files.length);
  const rec = {
    name: prev.name,
    size: prev.size || files.reduce((a, f) => a + (f.blob.size || 0), 0),
    savedAt: Date.now(),
    files,
    models: models.length ? models : [{ name: prev.name, files }],
    tf: prev.tf && Array.isArray(prev.tf.p)
      ? { p: prev.tf.p.slice(), q: (Array.isArray(prev.tf.q) ? prev.tf.q : [0, 0, 0, 1]).slice() }
      : undefined,
  };

  try { await dbPut(modelStoreKey(), rec); }
  catch (e) { setNote('复制失败：本机存储写不进去（可能空间不足）。', true); return false; }

  copyStepEdits(prev.name, prevKey, stepKey);
  setNote(`已把${stepLabel(prevKey)}的模型和编辑复制到${stepLabel(stepKey)}，正在重新载入…`);
  setTimeout(() => location.reload(), 450);
  return true;
}

/* ---------------- 复制本步 / 粘贴本步（任意两步之间搬运） ---------------- */

let stepClip = null;   // 最近一次「复制本步」的快照：模型记录 + 本步编辑

function clipStoreKey() {
  return 't3d-clip:' + location.pathname;
}

async function readStepClip() {
  if (stepClip) return stepClip;
  try {
    const c = await dbGet(clipStoreKey());
    if (c && c.model && Array.isArray(c.model.files) && c.model.files.length) stepClip = c;
  } catch (_) {}
  return stepClip;
}

function syncClipUI() {
  if (!ui) return;
  const btn = ui.querySelector('.t3d-paste-step');
  if (!btn) return;
  if (stepClip) {
    btn.textContent = `📋 粘贴（${stepLabel(stepClip.fromKey)}）`;
    btn.title = `把「${stepLabel(stepClip.fromKey)}」的模型（${stepClip.fromName}）和编辑粘贴到当前步骤（会覆盖本步原有模型）`;
  } else {
    btn.textContent = '📋 粘贴本步';
    btn.title = '先在一个步骤点「复制本步」，再切到这里粘贴（会覆盖本步原有模型）';
  }
}

// 复制本步：模型文件 + 本步全部编辑（只取本步分片，不连带同模型其它步骤）
async function copyCurrentStep() {
  if (!savedRecord) {
    setNote('本步还没有保存的模型，先上传模型再复制。', true);
    return false;
  }
  if (model) {
    syncMovesFromModel();
    syncRotationsFromModel();
  }
  if (viewReady && model) stepViews.set(stepKey, currentView());
  saveEdits(true);

  let rec = null;
  try { rec = await dbGet(modelStoreKey()); } catch (_) {}
  if (!rec || !Array.isArray(rec.files) || !rec.files.length) {
    setNote('本步的模型数据不完整，复制失败。', true);
    return false;
  }

  let bucket = null;
  try { bucket = JSON.parse(localStorage.getItem(storeKey()) || 'null'); } catch (_) {}
  const edits = {};
  ['deleted', 'moves', 'rotations', 'paints', 'anim', 'video', 'ratios', 'typeRatios', 'screws', 'groups', 'dupes', 'views'].forEach((b) => {
    if (bucket && bucket[b] && bucket[b][stepKey] !== undefined) {
      try { edits[b] = JSON.parse(JSON.stringify(bucket[b][stepKey])); } catch (_) {}
    }
  });

  stepClip = {
    v: 1,
    at: Date.now(),
    fromKey: stepKey,
    fromLabel: stepLabel(stepKey),
    fromName: rec.name,
    model: rec,
    edits,
  };
  // 存本机数据库：粘贴后页面会重载，剪贴板也能保留，可连续粘贴到多个步骤
  try { await dbPut(clipStoreKey(), stepClip); } catch (_) {}
  syncClipUI();
  setNote(`已复制${stepLabel(stepKey)}的模型（${rec.name}）和全部编辑。切到目标步骤后点「粘贴本步」。`);
  return true;
}

// 粘贴本步：把复制来的模型 + 编辑覆盖到当前步骤（其它步骤不受影响）
async function pasteCurrentStep() {
  const clip = await readStepClip();
  if (!clip || !clip.model || !Array.isArray(clip.model.files) || !clip.model.files.length) {
    setNote('还没有复制过任何步骤：先在要复制的步骤点「复制本步」。', true);
    return false;
  }
  if (stepKey === 'overview') {
    setNote('现在在总览页，先进到目标步骤再粘贴。', true);
    return false;
  }
  if (savedRecord) {
    const from = clip.fromKey === stepKey
      ? '刚才复制的本步内容'
      : `「${stepLabel(clip.fromKey)}」的模型和编辑`;
    if (!window.confirm(`本步已经有模型了，用${from}覆盖吗？`)) return false;
  }

  const copyFiles = (list) => (list || []).filter((f) => f && f.blob)
    .map((f) => ({ name: f.name, type: f.type || '', blob: f.blob }));
  const files = copyFiles(clip.model.files);
  if (!files.length) {
    setNote('剪贴板里的模型数据不完整，粘贴失败。', true);
    return false;
  }
  const list = Array.isArray(clip.model.models) && clip.model.models.length
    ? clip.model.models
    : [{ name: clip.model.name, files: clip.model.files }];
  const models = list.map((m) => ({ name: m.name || clip.model.name, files: copyFiles(m.files) })).filter((m) => m.files.length);
  const rec = {
    name: clip.model.name,
    size: clip.model.size || files.reduce((a, f) => a + (f.blob.size || 0), 0),
    savedAt: Date.now(),
    files,
    models: models.length ? models : [{ name: clip.model.name, files }],
    tf: clip.model.tf && Array.isArray(clip.model.tf.p)
      ? { p: clip.model.tf.p.slice(), q: (Array.isArray(clip.model.tf.q) ? clip.model.tf.q : [0, 0, 0, 1]).slice() }
      : undefined,
  };
  try { await dbPut(modelStoreKey(), rec); }
  catch (e) { setNote('粘贴失败：本机存储写不进去（可能空间不足）。', true); return false; }

  // 编辑跟着模型名分桶：只替换本步分片，同模型其它步骤保持不动
  const key = 't3d-edits:' + location.pathname + ':' + rec.name;
  let data = null;
  try { data = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) {}
  if (!data || typeof data !== 'object') data = { v: 2 };
  if (!data.v) data.v = 2;
  ['deleted', 'moves', 'rotations', 'paints', 'anim', 'video', 'ratios', 'typeRatios', 'screws', 'groups', 'dupes', 'views'].forEach((b) => {
    if (data[b] && data[b][stepKey] !== undefined) delete data[b][stepKey];
    const src = clip.edits ? clip.edits[b] : undefined;
    if (src !== undefined) {
      data[b] = data[b] || {};
      try { data[b][stepKey] = JSON.parse(JSON.stringify(src)); } catch (_) {}
    }
  });
  try { localStorage.setItem(key, JSON.stringify(data)); } catch (_) {}

  setNote(`已把「${stepLabel(clip.fromKey)}」的模型和编辑粘贴到${stepLabel(stepKey)}，正在重新载入…`);
  setTimeout(() => location.reload(), 450);
  return true;
}

/* ---------------- 存档导出 / 导入：换浏览器、换电脑也能还原 ---------------- */

let archiveBusy = false;

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(fr.error || new Error('读取模型失败'));
    fr.readAsDataURL(blob);
  });
}

function dataURLToBlob(dataUrl) {
  const s = String(dataUrl || '');
  const comma = s.indexOf(',');
  if (comma < 0) throw new Error('模型数据损坏');
  const head = s.slice(0, comma);
  const b64 = s.slice(comma + 1);
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function dbList(prefix) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const req = tx.objectStore(DB_STORE).openCursor();
    const out = [];
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      if (String(cur.key).indexOf(prefix) === 0) out.push({ key: String(cur.key), rec: cur.value });
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

function archiveStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

// 把本页所有步骤的模型文件、编辑数据、视角和五金件设置打包成一个对象
async function buildArchive() {
  if (viewReady && model) stepViews.set(stepKey, currentView());
  saveEdits(true);

  const path = location.pathname;
  const edits = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || k.indexOf('t3d-edits:' + path) !== 0) continue;
    try { edits[k] = JSON.parse(localStorage.getItem(k)); } catch (_) {}
  }

  const recs = await dbList(path + '::');
  const files = [];
  const fileIndex = new Map();
  const putFile = async (f) => {
    if (!f || !f.blob) return -1;
    if (fileIndex.has(f.blob)) return fileIndex.get(f.blob);
    const idx = files.length;
    files.push({ name: f.name || 'model.glb', type: f.type || '', data: await blobToDataURL(f.blob) });
    fileIndex.set(f.blob, idx);
    return idx;
  };
  const putList = async (list) => {
    const out = [];
    for (const f of list || []) {
      const i = await putFile(f);
      if (i >= 0) out.push(i);
    }
    return out;
  };

  const models = [];
  for (const { key, rec } of recs) {
    if (!rec) continue;
    const one = { key, name: rec.name || 'model.glb', size: rec.size || 0, tf: rec.tf || null };
    one.files = await putList(rec.files);
    one.models = [];
    for (const m of rec.models || []) {
      if (!m) continue;
      one.models.push({ name: m.name || one.name, files: await putList(m.files) });
    }
    models.push(one);
  }

  const prefs = {};
  try { prefs.screwType = localStorage.getItem('t3d-screw-type') || 'dd'; } catch (_) {}
  try { prefs.screwRatio = Number(localStorage.getItem('t3d-screw-ratio')) || 1; } catch (_) {}

  return { app: 't3d-archive', v: 1, path, savedAt: Date.now(), files, models, edits, prefs };
}

async function exportArchive() {
  if (archiveBusy) return;
  archiveBusy = true;
  setNote('正在打包存档（模型多的话要几秒）…');
  try {
    const data = await buildArchive();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const name = (data.path.split('/').filter(Boolean).pop() || 'model') + '-3D存档-' + archiveStamp() + '.json';
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    archiveBusy = false;
    if (!data.models.length) {
      setNote(`已导出编辑数据（还没有保存模型）。文件：${name}`, true);
      return;
    }
    setNote(`已导出 ${name}：${data.models.length} 个步骤、${data.files.length} 个模型文件、${Object.keys(data.edits).length} 份编辑数据，共 ${(blob.size / 1048576).toFixed(1)} MB。换浏览器后点「导入存档」选这个文件即可还原。`);
  } catch (e) {
    archiveBusy = false;
    setNote('导出失败：' + (e && e.message ? e.message : e), true);
  }
}

function fileListHasData(data) {
  const list = Array.isArray(data.files) ? data.files : [];
  return list.some((f) => f && typeof f.data === 'string' && f.data.length > 100);
}

async function importArchiveFile(file) {  if (!file || archiveBusy) return;
  archiveBusy = true;
  setNote('正在读取存档…');
  try {
    const text = await file.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) { throw new Error('文件不是有效的 JSON'); }
    if (!data || data.app !== 't3d-archive' || !Array.isArray(data.models)) {
      throw new Error('这不是本工具导出的存档文件');
    }
    if (!('indexedDB' in window)) {
      throw new Error('这个浏览器禁用了本机数据库（IndexedDB），模型存不进来。请用普通窗口（不是无痕）打开，并允许本站存储后重试');
    }
    if (!fileListHasData(data)) {
      throw new Error('存档里没有模型数据，可能导出时没保存模型');
    }

    const fromPath = data.path || '';
    const toPath = location.pathname;
    const fromPrefix = 't3d-edits:' + fromPath;
    const toPrefix = 't3d-edits:' + toPath;

    // 1) 编辑数据（按路径改名，换端口 / 换目录也能对上）
    let editCount = 0;
    Object.entries(data.edits || {}).forEach(([k, v]) => {
      const key = fromPath && k.indexOf(fromPrefix) === 0 ? toPrefix + k.slice(fromPrefix.length) : k;
      try { localStorage.setItem(key, JSON.stringify(v)); editCount++; } catch (_) {}
    });

    // 2) 模型文件
    const fileList = Array.isArray(data.files) ? data.files : [];
    const cache = new Map();
    const getFile = (i) => {
      if (cache.has(i)) return cache.get(i);
      const meta = fileList[i];
      if (!meta || !meta.data) return null;
      const blob = dataURLToBlob(meta.data);
      const f = new File([blob], meta.name || 'model.glb', { type: meta.type || blob.type || 'model/gltf-binary' });
      cache.set(i, f);
      return f;
    };
    const mkList = (list) => {
      const out = [];
      for (const i of list || []) {
        const f = getFile(i);
        if (f) out.push({ name: f.name, type: f.type || '', blob: f });
      }
      return out;
    };

    let recCount = 0;
    const failed = [];
    for (const m of data.models) {
      if (!m || !m.key) continue;
      const s = String(m.key);
      const suffix = s.indexOf('::') >= 0 ? s.slice(s.indexOf('::')) : '::' + stepKey;
      const rec = {
        name: m.name || 'model.glb',
        size: m.size || 0,
        savedAt: Date.now(),
        files: mkList(m.files),
        models: [],
        tf: m.tf || null,
      };
      for (const sub of m.models || []) {
        if (!sub) continue;
        rec.models.push({ name: sub.name || rec.name, files: mkList(sub.files) });
      }
      if (!rec.models.length) rec.models = [{ name: rec.name, files: rec.files }];
      if (!rec.files.length && rec.models[0].files.length) rec.files = rec.models[0].files;
      if (!rec.files.length) { failed.push(suffix + '（没有模型数据）'); continue; }
      try { await dbPut(toPath + suffix, rec); recCount++; }
      catch (e) { failed.push(suffix + '（' + ((e && e.name) || '写入失败') + '）'); }
    }

    if (!recCount && failed.length) {
      throw new Error('模型没能写入本机：' + failed.join('、') + '。多半是浏览器存储已满或被禁用，清理存储后重试');
    }

    // 3) 五金件类型与比例
    if (data.prefs && typeof data.prefs === 'object') {
      try { if (data.prefs.screwType) localStorage.setItem('t3d-screw-type', String(data.prefs.screwType)); } catch (_) {}
      try { if (data.prefs.screwRatio) localStorage.setItem('t3d-screw-ratio', String(data.prefs.screwRatio)); } catch (_) {}
    }

    archiveBusy = false;
    const editWarn = (data.edits && Object.keys(data.edits).length && !editCount)
      ? '；编辑数据没写进去（浏览器存储被禁用或已满）'
      : '';
    setNote(
      `存档已导入：${recCount} 个步骤的模型、${editCount} 份编辑数据${editWarn}` +
        (failed.length ? `；${failed.length} 个步骤失败：${failed.join('、')}` : '') +
        '。正在重新加载…',
      failed.length > 0 || Boolean(editWarn)
    );
    setTimeout(() => location.reload(), 900);
  } catch (e) {
    archiveBusy = false;
    setNote('导入失败：' + (e && e.message ? e.message : e), true);
  }
}

function loadSavedEdits() {
  stepEdits.clear();
  stepUndo.clear();
  stepHistory.clear();
  stepMoves.clear();
  stepRotations.clear();
  stepPaints.clear();
  stepAnim.clear();
  stepVideos.clear();
  stepRatios.clear();
  stepTypeRatios.clear();
  stepViews.clear();
  stepScrews.clear();
  stepDupes.clear();
  stepGroups.clear();
  screwSeq = 9000;
  groupSeq = 1;
  cameras = [];

  try {
    const raw = localStorage.getItem(storeKey());
    if (!raw) { renderCameras(); return; }
    const data = JSON.parse(raw);

    if (data && data.v === 2) {
      Object.entries(data.deleted || {}).forEach(([k, v]) => stepEdits.set(k, new Set(v)));
      Object.entries(data.moves || {}).forEach(([k, v]) => {
        const map = new Map();
        Object.entries(v || {}).forEach(([id, p]) => map.set(Number(id), p));
        if (map.size) stepMoves.set(k, map);
      });
      Object.entries(data.rotations || {}).forEach(([k, v]) => {
        const map = new Map();
        Object.entries(v || {}).forEach(([id, q]) => {
          if (Array.isArray(q) && q.length === 4) map.set(Number(id), q);
        });
        if (map.size) stepRotations.set(k, map);
      });
      Object.entries(data.anim || {}).forEach(([k, clip]) => {
        if (clip && Array.isArray(clip.keys) && clip.keys.length) stepAnim.set(k, clip);
      });
      Object.entries(data.paints || {}).forEach(([k, v]) => {
        const map = new Map();
        Object.entries(v || {}).forEach(([id, hex]) => {
          if (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)) map.set(Number(id), hex);
        });
        if (map.size) stepPaints.set(k, map);
      });
      Object.entries(data.video || {}).forEach(([k, v]) => {
        if (v && data.anim && data.anim[k]) stepVideos.set(k, true);
      });
      Object.entries(data.ratios || {}).forEach(([k, v]) => {
        const n = Number(v);
        if (isFinite(n) && n >= RATIO_MIN && n <= RATIO_MAX) stepRatios.set(k, n);
      });
      Object.entries(data.typeRatios || {}).forEach(([k, v]) => {
        const m = new Map();
        Object.entries(v || {}).forEach(([t, n]) => {
          const num = Number(n);
          if (isFinite(num) && num >= RATIO_MIN && num <= RATIO_MAX) m.set(t, num);
        });
        if (m.size) stepTypeRatios.set(k, m);
      });
      Object.entries(data.screws || {}).forEach(([k, list]) => {
        if (!Array.isArray(list) || !list.length) return;
        const items = list.filter((s) => s && Array.isArray(s.p)).map((s) => ({
          id: Number(s.id),
          p: s.p,
          type: HW_TYPES[s.type] ? s.type : 'dd',
        }));
        items.forEach((s) => { if (s.id >= screwSeq) screwSeq = s.id + 1; });
        if (items.length) stepScrews.set(k, items);
      });
      Object.entries(data.groups || {}).forEach(([k, list]) => {
        if (!Array.isArray(list) || !list.length) return;
        const items = list.filter((g) => g && Array.isArray(g.ids)).map((g) => ({
          id: Number(g.id) || 0,
          name: g.name || '组',
          ids: g.ids.map(Number).filter((n) => Number.isFinite(n)),
        })).filter((g) => g.ids.length);
        items.forEach((g) => { if (g.id >= groupSeq) groupSeq = g.id + 1; });
        if (items.length) stepGroups.set(k, items);
      });
      Object.entries(data.dupes || {}).forEach(([k, list]) => {
        if (!Array.isArray(list) || !list.length) return;
        const items = list.filter((d) => d && Array.isArray(d.p)).map((d) => ({
          id: Number(d.id) || 0,
          src: Number(d.src),
          p: d.p.map(Number),
          q: Array.isArray(d.q) && d.q.length === 4 ? d.q.map(Number) : [0, 0, 0, 1],
          s: Array.isArray(d.s) && d.s.length === 3 ? d.s.map(Number) : [1, 1, 1],
          paint: typeof d.paint === 'string' ? d.paint : null,
        })).filter((d) => Number.isFinite(d.src));
        items.forEach((d) => { if (d.id >= dupeSeq) dupeSeq = d.id + 1; });
        if (items.length) stepDupes.set(k, items);
      });
      if (Number.isFinite(Number(data.dupeSeq)) && Number(data.dupeSeq) > dupeSeq) dupeSeq = Number(data.dupeSeq);
      cameras = Array.isArray(data.cams) ? data.cams : [];
      camSeq = cameras.length;
      Object.entries(data.views || {}).forEach(([k, v]) => {
        if (v && Array.isArray(v.p) && v.p.length === 3 && Array.isArray(v.t) && v.t.length === 3) stepViews.set(k, v);
      });
    } else if (data && typeof data === 'object') {
      // 旧格式：{ step1: [ids] }
      Object.keys(data).forEach((k) => {
        if (Array.isArray(data[k])) stepEdits.set(k, new Set(data[k]));
      });
    }
  } catch (_) {}
  renderCameras();
}

function saveEdits(silent) {
  let ok = false;
  try {
    const data = { v: 2, deleted: {}, moves: {}, rotations: {}, paints: {}, anim: {}, video: {}, cams: cameras };
    stepEdits.forEach((set, key) => { if (set.size) data.deleted[key] = [...set]; });
    stepMoves.forEach((map, key) => {
      if (!map.size) return;
      const o = {};
      map.forEach((p, id) => { o[id] = p; });
      data.moves[key] = o;
    });
    stepRotations.forEach((map, key) => {
      if (!map.size) return;
      const o = {};
      map.forEach((q, id) => { o[id] = q; });
      data.rotations[key] = o;
    });
    stepPaints.forEach((map, key) => {
      if (!map.size) return;
      const o = {};
      map.forEach((hex, id) => { if (hex) o[id] = hex; });
      if (Object.keys(o).length) data.paints[key] = o;
    });
    stepAnim.forEach((clip, key) => {
      if (clip && clip.keys && clip.keys.length) data.anim[key] = clip;
    });
    stepVideos.forEach((on, key) => {
      if (on && data.anim[key]) data.video[key] = 1;
    });
    const ratios = {};
    stepRatios.forEach((v, key) => {
      const n = Math.round(v * 100) / 100;
      if (isFinite(n) && n >= RATIO_MIN && n <= RATIO_MAX) ratios[key] = n;
    });
    if (Object.keys(ratios).length) data.ratios = ratios;
    const typeRatios = {};
    stepTypeRatios.forEach((m, key) => {
      const o = {};
      m.forEach((v, t) => {
        const n = Math.round(v * 100) / 100;
        if (isFinite(n) && n >= RATIO_MIN && n <= RATIO_MAX) o[t] = n;
      });
      if (Object.keys(o).length) typeRatios[key] = o;
    });
    if (Object.keys(typeRatios).length) data.typeRatios = typeRatios;
    const screws = {};
    stepScrews.forEach((list, key) => {
      if (!list || !list.length) return;
      screws[key] = list.map((item) => {
        const mesh = meshById.get(item.id);
        return {
          id: item.id,
          p: mesh ? mesh.position.toArray() : item.p,
          type: (mesh && mesh.userData.t3dScrewType) || item.type || 'dd',
        };
      });
    });
    const groups = {};
    stepGroups.forEach((list, key) => {
      if (!list || !list.length) return;
      groups[key] = list.map((g) => ({ id: g.id, name: g.name, ids: [...g.ids] }));
    });
    if (Object.keys(groups).length) data.groups = groups;
    if (Object.keys(screws).length) data.screws = screws;
    const dupes = {};
    stepDupes.forEach((list, key) => {
      if (!list || !list.length) return;
      dupes[key] = list.map((d) => {
        const mesh = meshById.get(d.id);
        return {
          id: d.id, src: d.src,
          p: mesh ? mesh.position.toArray() : d.p,
          q: mesh ? mesh.quaternion.toArray() : d.q,
          s: mesh ? mesh.scale.toArray() : (d.s || [1, 1, 1]),
          paint: (stepPaints.get(key) || new Map()).get(d.id) || d.paint || null,
        };
      });
    });
    if (Object.keys(dupes).length) { data.dupes = dupes; data.dupeSeq = dupeSeq; }
    const views = {};
    stepViews.forEach((v, key) => {
      if (v && Array.isArray(v.p) && Array.isArray(v.t)) views[key] = v;
    });
    if (Object.keys(views).length) data.views = views;
    localStorage.setItem(storeKey(), JSON.stringify(data));
    ok = true;
  } catch (_) {}
  if (!silent) {
    setNote(ok
      ? `已保存「${stepLabel(stepKey)}」的视角、删除、移动、旋转、动画和五金件（保存在本机，明天打开同一链接仍在）。`
      : `保存失败：浏览器本机存储空间不足（动画帧太多）。请先删掉部分帧再保存。`, !ok);
  }
  return ok;
}

function applyStepState() {
  if (!model) return;
  // 五金件比例按步骤：读取本步骤自己的比例
  screwRatio = currentScrewRatio();
  updateRatioUI();
  syncStepScrews();
  syncStepDupes();
  const hidden = stepEdits.get(stepKey) || new Set();
  const moves = stepMoves.get(stepKey) || new Map();
  const rotations = stepRotations.get(stepKey) || new Map();
  const paints = stepPaints.get(stepKey) || new Map();
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.visible = !hidden.has(o.userData.t3dId);
    const base = o.userData.t3dBase;
    if (base) {
      const m = moves.get(o.userData.t3dId);
      if (m) o.position.fromArray(m);
      else o.position.copy(base);
    }
    const baseQ = o.userData.t3dBaseQ;
    if (baseQ) {
      const q = rotations.get(o.userData.t3dId);
      if (q) o.quaternion.fromArray(q);
      else o.quaternion.copy(baseQ);
    }
    const hex = paints.get(o.userData.t3dId);
    if (hex) applyMeshPaint(o, hex);
    else if (o.userData.t3dPaintMat) clearMeshPaint(o);
  });
  clearSelection();
  updateStepUI();
  updateTimelineUI();
  if (transform) {
    if (clickMode === 'move' || clickMode === 'rotate') {
      setTransformMode(clickMode === 'rotate' ? 'rotate' : 'translate');
      transform.enabled = true;
      transform.visible = true;
      attachSelection();
    }
    else { transform.enabled = false; transform.detach(); transform.visible = false; }
    if (playing) transform.enabled = false;
  }
  showStepTailFrame();     // 本步动画已同步时，默认显示尾帧（装配完成的样子）
  holeCacheModel = null;   // 可见性 / 位置变了，孔位下次吸附时重算
}

function updateStepUI() {
  if (!ui) return;
  ui.querySelector('.t3d-step-name').textContent = stepLabel(stepKey);
  const count = (stepEdits.get(stepKey) || new Set()).size;
  ui.querySelector('.t3d-step-count').textContent = '已删 ' + count;
  const copyBtn = ui.querySelector('.t3d-copy-prev');
  if (copyBtn) {
    const num = Number(String(stepKey).replace('step', ''));
    const prevNum = Number.isFinite(num) ? num - 1 : 0;
    copyBtn.disabled = !(prevNum >= 1);
    copyBtn.textContent = prevNum >= 1
      ? `⧉ 复制第 ${prevNum} 步（模型 + 编辑）`
      : '⧉ 复制上一步（模型 + 编辑）';
  }
  const undoBtn = ui.querySelector('.t3d-undo');
  const stack = stepUndo.get(stepKey) || [];
  undoBtn.disabled = stack.length === 0;
}

// 换新的主模型时：旧模型按部件编号记的删除 / 位移 / 旋转 / 上色 / 打组 / 动画都不再对应，
// 留着会把新模型按编号整片隐藏（看起来像“没显示”），所以必须清掉
function resetStepForNewModel() {
  const had = (stepEdits.get(stepKey) || new Set()).size +
    (stepMoves.get(stepKey) || new Map()).size +
    (stepRotations.get(stepKey) || new Map()).size +
    (stepPaints.get(stepKey) || new Map()).size +
    (stepAnim.get(stepKey)?.keys?.length || 0) +
    (stepScrews.get(stepKey) || []).length +
    (stepGroups.get(stepKey) || []).length;
  stepEdits.delete(stepKey);
  stepUndo.delete(stepKey);
  stepHistory.delete(stepKey);
  stepMoves.delete(stepKey);
  stepRotations.delete(stepKey);
  stepPaints.delete(stepKey);
  stepAnim.delete(stepKey);
  stepVideos.delete(stepKey);
  stepScrews.delete(stepKey);
  stepGroups.delete(stepKey);
  stepDupes.delete(stepKey);
  stepTypeRatios.delete(stepKey);
  stepViews.delete(stepKey);   // 旧视角是按旧模型取的景，换模型后自动重新对准
  syncStepDupes();
  syncStepScrews();
  saveEdits(true);
  return had;
}

function resetStep() {
  if (!model) return;
  stepEdits.set(stepKey, new Set());
  stepUndo.set(stepKey, []);
  stepHistory.set(stepKey, []);
  stepMoves.delete(stepKey);
  stepRotations.delete(stepKey);
  stepPaints.delete(stepKey);
  stepAnim.delete(stepKey);
  stepVideos.delete(stepKey);
  stepViews.delete(stepKey);
  stepScrews.delete(stepKey);
  stepGroups.delete(stepKey);
  stepDupes.delete(stepKey);
  stepTypeRatios.delete(stepKey);
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.visible = true;
    if (o.userData.t3dBase) o.position.copy(o.userData.t3dBase);
    if (o.userData.t3dBaseQ) o.quaternion.copy(o.userData.t3dBaseQ);
    if (o.userData.t3dPaintMat) clearMeshPaint(o);
  });
  syncStepDupes();
  syncStepScrews();
  clearSelection();
  updateStepUI();
  updateTimelineUI();
  saveEdits(true);
  setNote(`已清除「${stepLabel(stepKey)}」的删除、移动、旋转、上色、打组、动画和 DD 螺丝，模型恢复完整。`);
}

/* ---------------- Three.js 场景 ---------------- */

function ensureScene() {
  if (renderer) return;
  const w = Math.max(wrap.clientWidth, 2);
  const h = Math.max(wrap.clientHeight, 2);

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(fitPixelRatio(w, h));
  renderer.setSize(w, h, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // 场景不动时不重画阴影贴图，只有播放、拖动或刚操作过才更新
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(MILK);

  camera = new THREE.PerspectiveCamera(LENS_FOV, w / h, 0.01, 100000);
  camera.position.set(0.55, 0.5, 0.85).normalize().multiplyScalar(90);

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI;   // 允许转到地面下方，做仰视
  controls.minDistance = 0.01;
  controls.maxDistance = 5000;

  controls.addEventListener('start', () => {
    if (!ui) return;
    ui.querySelectorAll('.t3d-views button').forEach((b) => b.classList.remove('active'));
  });

  controls.addEventListener('end', () => rememberView());
  controls.addEventListener('change', () => { rememberView(1200); lastInputAt = performance.now(); });

  canvas.addEventListener('wheel', markInput, { passive: true });
  canvas.addEventListener('pointermove', markInput, { passive: true });

  controls.addEventListener('end', () => syncCamRigs());

  scene.add(new THREE.HemisphereLight(0xfffdf6, 0xe4dcc9, 1.05));

  dirLight = new THREE.DirectionalLight(0xfffdf7, 2.0);
  dirLight.position.set(6, 10, 7);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(1024, 1024);
  scene.add(dirLight);
  scene.add(dirLight.target);

  const fill = new THREE.DirectionalLight(0xfffdf7, 0.5);
  fill.position.set(-8, 5, -6);
  scene.add(fill);

  transform = new TransformControls(camera, canvas);
  transform.setMode('translate');
  transform.setSize(0.85);
  transform.addEventListener('dragging-changed', (e) => {
    controls.enabled = !e.value && !playing;
    const obj = transform.object;
    if (e.value) {
      if (obj === groupPivot) { startMultiDrag(); dragStart = null; clonePlan = takeClonePlan(); return; }
      dragStart = obj && obj.isMesh && obj.userData.t3dBase
        ? { id: obj.userData.t3dId, pos: obj.position.clone(), q: obj.quaternion.clone() }
        : obj === model ? { model: true, pos: obj.position.clone(), q: obj.quaternion.clone() }
        : null;
      clonePlan = takeClonePlan();
      return;
    }
    if (obj === groupPivot) {
      const items = multiDrag ? multiDrag.items.map((it) => it.mesh) : [];
      endMultiDrag();
      hideSnapRing();
      if (!finishClone()) {
        if (items.some((m) => !isHwMesh(m))) holeCacheModel = null;   // 部件动了，孔位要重算
        const hw = items.filter(isHwMesh);
        if (hw.length && hw.length === items.length && transform && transform.getMode() === 'translate' && snapHardware(hw)) {
          syncMovesFromModel();
          syncRotationsFromModel();
          saveEdits(true);
          setNote(`已吸附 ${hw.length} 个五金件到最近的孔位（已存到当前步骤）。`);
        }
      }
      return;
    }
    if (obj && obj.isMesh) {
      if (finishClone()) { hideSnapRing(); dragStart = null; return; }
      const changed = dragStart && dragStart.id === obj.userData.t3dId && (
        dragStart.pos.distanceToSquared(obj.position) > 1e-12 || 1 - Math.abs(dragStart.q.dot(obj.quaternion)) > 1e-10
      );
      if (changed) pushHistory({
        type: 'transform', id: obj.userData.t3dId,
        from: dragStart.pos.toArray(), fromQ: dragStart.q.toArray(),
      });
      const snapped = changed && clickMode === 'move' && isHwMesh(obj) ? snapHardware([obj]) : 0;
      if (changed && !isHwMesh(obj)) holeCacheModel = null;   // 部件动了，孔位要重算
      syncMovesFromModel();
      syncRotationsFromModel();
      saveEdits(true);
      hideSnapRing();
      if (changed) {
        setNote(snapped
          ? '已吸附到孔位：轴线对准孔、位置对中，已存到当前步骤。'
          : (clickMode === 'rotate' ? '已旋转该部件，并保存到当前步骤。' : '已移动该部件，并保存到当前步骤。'));
      }
    } else {
      if (obj === model && dragStart && (
        dragStart.pos.distanceToSquared(obj.position) > 1e-12 || 1 - Math.abs(dragStart.q.dot(obj.quaternion)) > 1e-10
      )) pushHistory({ type: 'modelTransform', p: dragStart.pos.toArray(), q: dragStart.q.toArray() });
      scheduleTransformSave();
      finishClone();
    }
    dragStart = null;
  });
  transform.addEventListener('objectChange', () => {
    if (groupPivot && transform.object === groupPivot && multiDrag) applyMultiDrag();
    updateSnapRing();
  });
  transform.visible = false;
  scene.add(transform);

  camRigRoot = new THREE.Group();
  camRigRoot.name = 't3d-cam-rigs';
  scene.add(camRigRoot);

  loop();
}

function buildGround(maxDim) {
  if (grid) {
    scene.remove(grid);
    grid.geometry.dispose();
    grid.material.dispose();
  }
  if (ground) {
    scene.remove(ground);
    ground.geometry.dispose();
    ground.material.dispose();
  }
  const size = Math.max(maxDim * 4, 1);

  grid = new THREE.GridHelper(size, 40, 0xdfd8c8, 0xece7db);
  grid.material.transparent = true;
  grid.material.opacity = 0.9;
  scene.add(grid);

  ground = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.ShadowMaterial({ color: 0x6b6353, opacity: 0.12 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.0005 * Math.max(maxDim, 1);
  ground.receiveShadow = true;
  scene.add(ground);
}

/* ---------------- 视角存档：明天打开还是同一个界面 ---------------- */

function currentView() {
  if (!camera || !controls) return null;
  return {
    p: camera.position.toArray().map((n) => +n.toFixed(5)),
    t: controls.target.toArray().map((n) => +n.toFixed(5)),
    up: camera.up.toArray().map((n) => +n.toFixed(3)),
  };
}

function applyView(v) {
  if (!camera || !controls) return false;
  if (!v || !Array.isArray(v.p) || v.p.length !== 3 || !Array.isArray(v.t) || v.t.length !== 3) return false;
  camera.position.fromArray(v.p);
  controls.target.fromArray(v.t);
  if (Array.isArray(v.up) && v.up.length === 3) camera.up.fromArray(v.up);
  camera.lookAt(controls.target);
  camera.updateProjectionMatrix();
  clipDist = 0;
  controls.update();
  return true;
}

// 相机一动就记下来，停手 800ms 后写进本机
function rememberView(delay) {
  if (!viewReady || !model || !camera || !controls) return;
  if (playing || recActive) return;   // 播放动画时不覆盖保存的视角
  stepViews.set(stepKey, currentView());
  if (viewTimer) clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    viewTimer = 0;
    saveEdits(true);
  }, typeof delay === 'number' ? delay : 800);
}

function fitCamera(box) {
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const dir = new THREE.Vector3(0.5, 0.42, 0.76).normalize();
  const dist = fitDistanceFor(box, dir, new THREE.Vector3(0, 1, 0));

  camera.up.set(0, 1, 0);
  camera.fov = LENS_FOV;
  camera.near = Math.max(dist / 500, 1e-5);
  camera.far = Math.max(dist * 20, 50);
  camera.updateProjectionMatrix();

  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(dir, dist);
  controls.minDistance = Math.max(dist * 0.16, 0.005);
  controls.maxDistance = dist * 5;
  clipDist = 0;
  controls.update();

  dirLight.position.set(maxDim * 2.2, maxDim * 3.4, maxDim * 2.4);
  dirLight.shadow.camera.left = -maxDim * 2;
  dirLight.shadow.camera.right = maxDim * 2;
  dirLight.shadow.camera.top = maxDim * 2;
  dirLight.shadow.camera.bottom = -maxDim * 2;
  dirLight.shadow.camera.near = maxDim * 0.1;
  dirLight.shadow.camera.far = maxDim * 12;
  dirLight.shadow.camera.updateProjectionMatrix();
  dirLight.target.position.set(0, 0, 0);
  dirLight.target.updateMatrixWorld();

  moveStep = Math.max(maxDim * 0.015, 0.0005);
  syncCamRigs();
}

function disposeModel() {
  if (transform) transform.detach();
  if (!model) return;
  holeCache = [];
  holeCacheModel = null;
  model.traverse((o) => {
    if (o.isMesh && !o.userData.t3dScrew) {
      o.geometry?.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        if (!m) return;
        ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'].forEach((k) => m[k]?.dispose?.());
        m.dispose();
      });
    }
  });
  scene.remove(model);
  model = null;
  meshById.clear();
}

function handleFiles(files, mode) {
  if (!files || !files.length) return;
  const archive = files.length === 1 ? files.find((f) => /\.json$/i.test(f.name)) : null;
  if (archive) { importArchiveFile(archive); return; }
  const main = files.find((f) => /\.(glb|gltf)$/i.test(f.name));
  const step = files.find((f) => /\.(step|stp)$/i.test(f.name));

  if (!main) {
    if (step) {
      fileNameEl.textContent = step.name;
      fileNameEl.classList.add('on');
      setNote('浏览器无法直接渲染 STEP。请先用 Blender / FreeCAD 导出为 .glb 或 .gltf 后再上传。', true);
    } else {
      setNote('请选择 .glb / .gltf 模型文件。', true);
    }
    return;
  }

  if (mode === 'append' && model) {
    appendModelFiles(files);
    return;
  }

  loadFiles(files, { persist: true });
}

// 给模型里的每个网格分配唯一 id 与基准位置（叠加导入时继续往后编号）
function registerMeshes(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.userData.t3dId = meshIdSeq++;
    o.userData.t3dBase = o.position.clone();
    o.userData.t3dBaseQ = o.quaternion.clone();
    o.userData.t3dBaseMat = o.material;
    meshById.set(o.userData.t3dId, o);
    o.castShadow = true;
    // 模型表面不接收自身的阴影贴图采样，避免低分辨率阴影在平整面上产生斑点/条纹；
    // 仍向地面投射柔和阴影（ground.receiveShadow = true）。
    o.receiveShadow = false;
    if (o.material) o.material.side = THREE.FrontSide;
  });
}

// 叠加导入：把新模型摆到现有内容右侧、底面贴地，然后存进本步存档
function appendModelFiles(files, opts = {}) {
  const main = files.find((f) => /\.(glb|gltf)$/i.test(f.name));
  if (!main || !model) return;

  ensureScene();
  if (!rafId) loop();
  if (!opts.restore) setNote(`正在导入 ${main.name}…`);

  const urls = new Map();
  files.forEach((f) => urls.set(f.name, URL.createObjectURL(f)));
  const loader = new GLTFLoader();
  loader.manager.setURLModifier((url) => urls.get(url.split('/').pop()) || url);

  loader.load(
    urls.get(main.name),
    (gltf) => {
      const g = gltf.scene;
      model.updateMatrixWorld(true);
      const prevBox = new THREE.Box3().setFromObject(model);
      registerMeshes(g);
      model.add(g);
      placeBeside(g, prevBox);
      model.updateMatrixWorld(true);
      holeCacheModel = null;   // 叠加了新模型，孔位要重新识别
      ensureHoles();

      if (opts.restore) refreshModelLabel();
      else addModelToRecord(main.name, files);

      const box = new THREE.Box3().setFromObject(model);
      buildGround(Math.max(...box.getSize(new THREE.Vector3()).toArray()));
      resize();
      fitCamera(box);

      if (!opts.restore) {
        setNote(`已叠加「${main.name}」，本步共 ${modelCount()} 个模型：各自点选、拖动、上色、删除，互不影响。`);
      }
      if (typeof opts.onDone === 'function') opts.onDone();
    },
    undefined,
    (err) => {
      console.error(err);
      setNote('导入失败：请确认是完整的 .glb / .gltf（.gltf 需同时选择 .bin 与贴图）。', true);
      if (typeof opts.onDone === 'function') opts.onDone();
    }
  );
}

// 把新模型放到已有内容右侧、与地面平齐
function placeBeside(g, prevBox) {
  model.updateMatrixWorld(true);
  const nb = new THREE.Box3().setFromObject(g);
  if (nb.isEmpty()) return;
  const gap = prevBox.isEmpty() ? 0 : Math.max(prevBox.getSize(new THREE.Vector3()).x, 0.001) * 0.14;
  const delta = new THREE.Vector3(
    (prevBox.isEmpty() ? 0 : prevBox.max.x + gap) - nb.min.x,
    -nb.min.y,
    (prevBox.isEmpty() ? 0 : prevBox.getCenter(new THREE.Vector3()).z) - (nb.min.z + nb.max.z) / 2
  );
  const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  g.position.add(delta.applyMatrix3(new THREE.Matrix3().setFromMatrix4(inv)));
  g.updateMatrixWorld(true);
}

// 恢复本步叠加的模型（按保存顺序依次导入）
function restoreExtras(list) {
  let i = 0;
  const next = () => {
    if (i >= list.length) { refreshModelLabel(); return; }
    const m = list[i++];
    const files = (m.files || [])
      .filter((f) => f && f.blob)
      .map((f) => new File([f.blob], f.name, { type: f.type || '' }));
    if (!files.length) { next(); return; }
    appendModelFiles(files, { restore: true, onDone: next });
  };
  next();
}

function loadFiles(files, opts = {}) {
  const main = files.find((f) => /\.(glb|gltf)$/i.test(f.name));
  if (!main) return;

  ensureScene();
  if (!rafId) loop();
  viewReady = false;
  if (viewTimer) { clearTimeout(viewTimer); viewTimer = 0; }

  const sizeMB = (main.size / 1048576).toFixed(1);
  fileNameEl.textContent = `${main.name} · ${sizeMB} MB`;
  fileNameEl.classList.add('on');
  if (!opts.restore) setNote(opts.persist ? '正在解析模型…' : '正在载入…');

  const urls = new Map();
  files.forEach((f) => urls.set(f.name, URL.createObjectURL(f)));

  const loader = new GLTFLoader();
  loader.manager.setURLModifier((url) => {
    const key = url.split('/').pop();
    return urls.get(key) || url;
  });

  loader.load(
    urls.get(main.name),
    (gltf) => {
      disposeModel();
      model = gltf.scene;
      meshIdSeq = 0;
      registerMeshes(model);

      scene.add(model);
      if (transform) {
        transform.enabled = clickMode === 'move' || clickMode === 'rotate';
        transform.visible = clickMode === 'move' || clickMode === 'rotate';
        if (clickMode === 'move' || clickMode === 'rotate') {
          setTransformMode(clickMode === 'rotate' ? 'rotate' : 'translate');
          transform.attach(model);
        }
        else transform.detach();
      }

      modelKey = main.name;
      stepKey = readStepKey();
      loadSavedEdits();
      // 换新模型：清掉本步按部件编号记的旧编辑，否则新模型会被整片隐藏
      if (opts.persist) pendingResetNote = resetStepForNewModel() > 0;

      alignModel();

      // 恢复上次保存的位置 / 旋转
      if (opts.tf && Array.isArray(opts.tf.p)) {
        model.position.fromArray(opts.tf.p);
        if (Array.isArray(opts.tf.q) && opts.tf.q.length === 4) model.quaternion.fromArray(opts.tf.q);
        model.updateMatrixWorld(true);
      }

      applyStepState();
      ensureHoles();   // 先把孔位算好，拖动五金件时直接吸附

      const box = new THREE.Box3().setFromObject(model);
      buildGround(Math.max(...box.getSize(new THREE.Vector3()).toArray()));
      resize();
      fitCamera(box);
      // 恢复本步上次的视角：明天打开就是同一个界面
      if (!(opts.view && applyView(opts.view))) applyView(stepViews.get(stepKey));
      viewReady = true;
      stepViews.set(stepKey, currentView());

      layer.classList.add('has-model');
      wrap.classList.add('t3d-has-model');
      ui.classList.remove('open');
      ui.querySelector('.t3d-launch-text').textContent = '模型控制';
      resize();

      const savedCount = (stepEdits.get(stepKey) || new Set()).size;
      prefetchNextStep();

      if (opts.persist) {
        setNote('已加载，正在保存到本机…');
        persistModel(files, main.name);
      } else if (opts.restore) {
        setNote(
          opts.switching
            ? `已切到${stepLabel(stepKey)}：加载本步模型（${main.name}）。`
            : (savedCount
              ? `已恢复上次保存的模型（${main.name}），${stepLabel(stepKey)}有 ${savedCount} 处删除。`
              : `已恢复上次保存的模型（${main.name}）。`)
        );
      } else {
        setNote(
          savedCount
            ? `已加载。${stepLabel(stepKey)}恢复 ${savedCount} 处已保存的删除，其他步骤仍是完整模型。`
            : '已加载。拖拽三色箭头移动，点击或框选部件进行编辑。'
        );
      }

      const extras = Array.isArray(opts.extras) ? opts.extras : [];
      if (extras.length) restoreExtras(extras);
    },
    (xhr) => {
      if (xhr.total) setNote(`加载中 ${Math.round((xhr.loaded / xhr.total) * 100)}%`);
    },
    (err) => {
      console.error(err);
      setNote('模型加载失败，请确认文件完整（.gltf 需同时选择 .bin / 贴图）。', true);
    }
  );
}

function alignModel() {
  if (!model) return;
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  model.position.x += -center.x;
  model.position.z += -center.z;
  model.position.y += -box.min.y;
  model.updateMatrixWorld(true);

  if (controls) {
    const size = box.getSize(new THREE.Vector3());
    controls.target.set(0, size.y * 0.42, 0);
    controls.update();
  }
  scheduleTransformSave();
}

function moveModel(axis, dir) {
  if (!model) return;
  model.position[axis] += dir * moveStep;
  scheduleTransformSave();
}

function setView(kind) {
  if (!model) return;
  const box = new THREE.Box3().setFromObject(model);
  if (box.isEmpty()) return;

  const center = box.getCenter(new THREE.Vector3());

  const dirs = {
    front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0],
    right: [1, 0, 0], top: [0, 1, 0.0001], iso: [1, 0.85, 1],
    bottom: [0, -1, 0.0001], isoBottom: [1, -0.85, 1],
  };
  const dir = new THREE.Vector3(...(dirs[kind] || dirs.iso)).normalize();
  const upMap = { top: [0, 0, -1], bottom: [0, 0, 1] };
  const up = new THREE.Vector3(...(upMap[kind] || [0, 1, 0]));
  const dist = fitDistanceFor(box, dir, up);

  camera.up.copy(up);
  camera.fov = LENS_FOV;
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.lookAt(center);

  controls.target.copy(center);
  camera.updateProjectionMatrix();
  clipDist = 0;
  controls.update();
}

function toggleViewLock() {
  if (!controls) return;
  viewLocked = !viewLocked;
  // 锁定视角：鼠标不能再旋转或拖动画面，只保留滚轮推拉；平移用键盘 W/A/S/D
  controls.enableRotate = !viewLocked;
  controls.enablePan = !viewLocked;
  controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
  if (controls.touches) controls.touches.ONE = THREE.TOUCH.ROTATE;

  const btn = ui.querySelector('.t3d-lock');
  btn.classList.toggle('active', viewLocked);
  btn.textContent = viewLocked ? '🔒 视角已锁定（点击解锁）' : '🔓 锁定视角';
  setNote(
    viewLocked
      ? '视角已锁定：用键盘 W/A/S/D 上下左右移动，滚轮推拉远近，鼠标拖动不会移动视角。'
      : '视角已解锁：可以自由旋转。'
  );
}

/* ---------------- 部件移动 ---------------- */

const ROTATE_STEP = THREE.MathUtils.degToRad(25);
const SCREW_ROTATE_STEP = THREE.MathUtils.degToRad(45);
// 螺丝体积很小：选中螺丝时放大操纵环，并提高轴环拖动灵敏度，
// 否则 45° 吸附要拖近 60px 才有第一格，看起来像“转不动”
const SCREW_GIZMO_SIZE = 1.3;
const SCREW_ROTATE_SPEED = 2.4;

// DD 螺丝单独旋转时按 45° 吸附；含普通部件时仍按 25°
function currentRotateStep() {
  const list = selectionMeshes();
  if (list.length && list.every((m) => m.userData && m.userData.t3dScrew)) return SCREW_ROTATE_STEP;
  return ROTATE_STEP;
}

// 面板上的「轴约束旋转」标注跟着选中对象切换 25° / 45°
function refreshRotateStepUI() {
  if (!ui) return;
  const deg = currentRotateStep() === SCREW_ROTATE_STEP ? 45 : 25;
  const label = ui.querySelector('.t3d-rotate-label b');
  if (label) label.textContent = `${deg}° / 次`;
  ui.querySelectorAll('.t3d-rotate button').forEach((b) => {
    const axis = String(b.dataset.axis || '').toUpperCase();
    const plus = String(b.dataset.dir) === '1';
    b.textContent = `${axis} ${plus ? '+' : '−'}${deg}°`;
    b.title = `绕 ${axis} 轴${plus ? '正' : '负'}向旋转 ${deg}°`;
  });
}

function setTransformMode(mode) {
  if (!transform) return;
  transform.setMode(mode);
  transform.setRotationSnap(currentRotateStep());
}

// 选中纯螺丝时：操纵环放大 + 轴环更灵敏，25° 部件保持原手感
function applyGizmoForSelection() {
  if (!transform) return;
  const list = selectionMeshes();
  const screwOnly = list.length > 0 && list.every((m) => m.userData && m.userData.t3dScrew);
  transform.setSize(screwOnly ? SCREW_GIZMO_SIZE : 0.85);
  transform.rotationSpeed = screwOnly ? SCREW_ROTATE_SPEED : 1;
}

function selectionMeshes() {
  return [...selected].filter((m) => m && m.isMesh && m.visible);
}

function ensureGroupPivot() {
  if (!groupPivot) {
    groupPivot = new THREE.Object3D();
    groupPivot.name = 't3d-group-pivot';
    scene.add(groupPivot);
  }
  return groupPivot;
}

function attachSelection() {
  if (!transform || !model) return;
  const list = selectionMeshes();
  if (list.length > 1) {
    const pivot = ensureGroupPivot();
    model.updateMatrixWorld(true);
    const box = new THREE.Box3();
    list.forEach((m) => box.expandByObject(m));
    if (box.isEmpty()) box.setFromCenterAndSize(list[0].getWorldPosition(new THREE.Vector3()), new THREE.Vector3(1, 1, 1));
    box.getCenter(pivot.position);
    pivot.rotation.set(0, 0, 0);
    pivot.quaternion.identity();
    pivot.scale.set(1, 1, 1);
    pivot.updateMatrixWorld(true);
    transform.attach(pivot);
  } else if (list.length === 1) {
    transform.attach(list[0]);
  } else {
    transform.attach(model);
  }
  setTransformMode(clickMode === 'rotate' ? 'rotate' : 'translate');
  applyGizmoForSelection();
  refreshRotateStepUI();
  transform.visible = true;
  transform.enabled = true;
}

function startMultiDrag() {
  const list = selectionMeshes();
  if (!groupPivot || list.length < 2) { multiDrag = null; return; }
  multiDrag = {
    pivotStart: groupPivot.position.clone(),
    pivotQStart: groupPivot.quaternion.clone(),
    items: list.map((m) => ({
      mesh: m,
      world: m.getWorldPosition(new THREE.Vector3()),
      worldQ: m.getWorldQuaternion(new THREE.Quaternion()),
      local: m.position.clone(),
      localQ: m.quaternion.clone(),
    })),
  };
}

function applyMultiDrag() {
  if (!multiDrag || !groupPivot) return;
  const delta = groupPivot.position.clone().sub(multiDrag.pivotStart);
  const deltaQ = groupPivot.quaternion.clone().multiply(multiDrag.pivotQStart.clone().invert());
  const rotating = transform && transform.getMode() === 'rotate';
  multiDrag.items.forEach((item) => {
    const m = item.mesh;
    const target = rotating
      ? item.world.clone().sub(multiDrag.pivotStart).applyQuaternion(deltaQ).add(groupPivot.position)
      : item.world.clone().add(delta);
    if (m.parent) m.parent.worldToLocal(target);
    m.position.copy(target);
    if (rotating) {
      const worldQ = deltaQ.clone().multiply(item.worldQ);
      const parentQ = m.parent ? m.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      m.quaternion.copy(parentQ.invert().multiply(worldQ));
    }
    m.updateMatrixWorld(true);
  });
}

function endMultiDrag() {
  if (!multiDrag) return;
  const items = multiDrag.items;
  multiDrag = null;
  const moved = items.filter((it) => it.mesh.position.distanceToSquared(it.local) > 1e-14 ||
    1 - Math.abs(it.mesh.quaternion.dot(it.localQ)) > 1e-10);
  if (!moved.length) return;
  pushHistory({
    type: 'moveMany',
    items: moved.map((it) => ({
      id: it.mesh.userData.t3dId,
      from: it.local.toArray(),
      fromQ: it.localQ.toArray(),
    })),
  });
  syncMovesFromModel();
  syncRotationsFromModel();
  saveEdits(true);
  setNote(`已整组${transform?.getMode() === 'rotate' ? '旋转' : '移动'} ${moved.length} 个部件，并保存到当前步骤。`);
}

function groupForMesh(mesh) {
  const id = mesh && mesh.userData.t3dId;
  if (id === undefined) return null;
  const groups = stepGroups.get(stepKey) || [];
  return groups.find((g) => g.ids.includes(id)) || null;
}

function selectGroup(group) {
  clearSelection();
  group.ids.forEach((id) => {
    const m = meshById.get(id);
    if (m && m.visible) { selected.add(m); setHighlight(m, true); }
  });
  updateSelectionUI();
  if (transform && (clickMode === 'move' || clickMode === 'rotate') && model) attachSelection();
}

function makeGroupFromSelection() {
  if (!model) return;
  const list = selectionMeshes();
  if (list.length < 2) {
    setNote('先框选或点选至少 2 个部件，再点「打组」。', true);
    return;
  }
  const ids = list.map((m) => m.userData.t3dId);
  const groups = stepGroups.get(stepKey) || [];
  const rest = groups
    .map((g) => ({ id: g.id, name: g.name, ids: g.ids.filter((id) => !ids.includes(id)) }))
    .filter((g) => g.ids.length > 1);
  const id = groupSeq++;
  const group = { id, name: '组' + String(id).padStart(2, '0'), ids };
  rest.push(group);
  stepGroups.set(stepKey, rest);
  saveEdits(true);
  setNote(`已把 ${ids.length} 个部件打成「${group.name}」：移动/旋转模式点组内任一部件即可整组编辑，按住 Alt 点选单个。`);
}

// 解组：解散选中部件所在的组，部件恢复独立（选择保留，方便再打组）
function ungroupSelection() {
  if (!model) return;
  const list = selectionMeshes();
  if (!list.length) {
    setNote('先框选或点选组里的部件，再点「解组」。', true);
    return;
  }
  const groups = stepGroups.get(stepKey) || [];
  const hit = new Set();
  list.forEach((m) => {
    const g = groupForMesh(m);
    if (g) hit.add(g.id);
  });
  if (!hit.size) {
    setNote('选中的部件不在任何组里，不需要解组。', true);
    return;
  }
  const removed = groups.filter((g) => hit.has(g.id));
  const rest = groups.filter((g) => !hit.has(g.id));
  if (rest.length) stepGroups.set(stepKey, rest);
  else stepGroups.delete(stepKey);
  saveEdits(true);
  updateSelectionUI();
  const names = removed.map((g) => g.name).join('、');
  const count = removed.reduce((n, g) => n + g.ids.length, 0);
  setNote(`已解散「${names}」，${count} 个部件恢复为独立部件，可单独移动/旋转。`);
}

function pickForMove(event) {
  const obj = pickAt(event);
  if (!obj) {
    clearSelection();
    if (transform && model) attachSelection();
    setNote(clickMode === 'rotate' ? '已选整体：拖动三色旋转环旋转整个模型。' : '已选整体：拖动三色箭头移动整个模型。');
    return;
  }
  const group = event.altKey ? null : groupForMesh(obj);
  if (group) {
    selectGroup(group);
    if (clickMode === 'move' || clickMode === 'rotate') attachSelection();
    setNote(`已选中「${group.name}」整组（${selected.size} 个），拖动三色控件整组${clickMode === 'rotate' ? '旋转' : '移动'}。`);
    return;
  }
  clearSelection();
  selected.add(obj);
  setHighlight(obj, true);
  updateSelectionUI();
  if (transform) attachSelection();
  const deg = currentRotateStep() === SCREW_ROTATE_STEP ? 45 : 25;
  setNote(clickMode === 'rotate'
    ? `已选中该部件：拖动 X/Y/Z 旋转环，每格吸附 ${deg}°。`
    : '已选中该部件：拖动三色箭头移动，只影响当前步骤。');
}

function syncMovesFromModel() {
  if (!model) return;
  const map = stepMoves.get(stepKey) || new Map();
  meshById.forEach((m, id) => {
    const base = m.userData.t3dBase;
    if (!base) return;
    if (m.position.distanceToSquared(base) > 1e-12) map.set(id, m.position.toArray());
    else map.delete(id);
  });
  if (map.size) stepMoves.set(stepKey, map);
  else stepMoves.delete(stepKey);
}

function syncRotationsFromModel() {
  if (!model) return;
  const map = stepRotations.get(stepKey) || new Map();
  meshById.forEach((m, id) => {
    const base = m.userData.t3dBaseQ;
    if (!base) return;
    if (1 - Math.abs(m.quaternion.dot(base)) > 1e-10) map.set(id, m.quaternion.toArray());
    else map.delete(id);
  });
  if (map.size) stepRotations.set(stepKey, map);
  else stepRotations.delete(stepKey);
}

function rotateSelectionStep(axis, dir) {
  if (!model || !['x', 'y', 'z'].includes(axis)) return;
  const list = selectionMeshes();
  const stepDeg = list.length && list.every((m) => m.userData && m.userData.t3dScrew) ? 45 : 25;
  const amount = THREE.MathUtils.degToRad(stepDeg) * (dir < 0 ? -1 : 1);
  const stepQ = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0),
    amount
  );

  if (!list.length) {
    pushHistory({ type: 'modelTransform', p: model.position.toArray(), q: model.quaternion.toArray() });
    model.quaternion.premultiply(stepQ).normalize();
    model.updateMatrixWorld(true);
    scheduleTransformSave();
    setNote(`模型已绕 ${axis.toUpperCase()} 轴旋转 ${dir < 0 ? '−' : '+'}${stepDeg}°。`);
    return;
  }

  model.updateMatrixWorld(true);
  const box = new THREE.Box3();
  list.forEach((m) => box.expandByObject(m));
  const center = box.getCenter(new THREE.Vector3());
  const items = list.map((m) => ({
    id: m.userData.t3dId,
    p: m.position.toArray(),
    q: m.quaternion.toArray(),
    world: m.getWorldPosition(new THREE.Vector3()),
    worldQ: m.getWorldQuaternion(new THREE.Quaternion()),
  }));
  items.forEach((item) => {
    const m = meshById.get(item.id);
    const p = item.world.clone().sub(center).applyQuaternion(stepQ).add(center);
    if (m.parent) m.parent.worldToLocal(p);
    m.position.copy(p);
    const worldQ = stepQ.clone().multiply(item.worldQ);
    const parentQ = m.parent ? m.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    m.quaternion.copy(parentQ.invert().multiply(worldQ)).normalize();
    m.updateMatrixWorld(true);
  });
  pushHistory({ type: 'moveMany', items: items.map((it) => ({ id: it.id, from: it.p, fromQ: it.q })) });
  syncMovesFromModel();
  syncRotationsFromModel();
  saveEdits(true);
  if (transform && (clickMode === 'move' || clickMode === 'rotate')) attachSelection();
  setNote(`已选部件绕 ${axis.toUpperCase()} 轴旋转 ${dir < 0 ? '−' : '+'}${stepDeg}°，已保存到当前步骤。`);
}

/* ---------------- 摄影机 ---------------- */

function renderCameras() {
  if (!ui) return;
  const sel = ui.querySelector('.t3d-cam-list');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="-1">自由视角</option>' +
    cameras.map((c, i) => `<option value="${i}">${c.name}</option>`).join('');
  if (current && Number(current) >= 0 && Number(current) < cameras.length) sel.value = current;
  else sel.value = '-1';
}

function addCamera() {
  if (!camera || !controls) return;
  camSeq += 1;
  const cam = {
    name: '摄影机' + String(camSeq).padStart(2, '0'),
    p: camera.position.toArray(),
    t: controls.target.toArray(),
  };
  cameras.push(cam);
  activeCam = cameras.length - 1;
  renderCameras();
  syncCamRigs();
  ui.querySelector('.t3d-cam-list').value = String(activeCam);
  saveEdits(true);
  setNote(`已新建 ${cam.name}，并已调用：W/A/S/D 平移视角，Delete 删除。`);
}

function deleteCamera() {
  const sel = ui.querySelector('.t3d-cam-list');
  const i = Number(sel.value);
  if (!(i >= 0 && cameras[i])) {
    setNote('当前是自由视角，没有可删除的摄影机。', true);
    return;
  }
  const name = cameras[i].name;
  cameras.splice(i, 1);
  activeCam = -1;
  renderCameras();
  syncCamRigs();
  sel.value = '-1';
  saveEdits(true);
  setNote(`已删除 ${name}。`);
}

function applyCamera(i) {
  const cam = cameras[i];
  if (!cam || !camera || !controls) return;
  camera.position.fromArray(cam.p);
  controls.target.fromArray(cam.t);
  controls.update();
  activeCam = i;
  syncCamRigs();
  setNote(`已调用 ${cam.name}：W/A/S/D 平移视角，Delete 删除。`);
}

function persistActiveCam() {
  const cam = cameras[activeCam];
  if (!cam || !camera || !controls) return;
  cam.p = camera.position.toArray();
  cam.t = controls.target.toArray();
  saveEdits(true);
}

/* ---------------- 摄影机实体（3ds Max 风格） ---------------- */

function buildCamRig() {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x33415c, metalness: 0.35, roughness: 0.55 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xf3efe4, metalness: 0.1, roughness: 0.72 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x9dbcd8, metalness: 0.55, roughness: 0.2 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.62, 1.15), bodyMat);
  g.add(body);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.42), trimMat);
  head.position.set(0, 0.37, 0.16);
  g.add(head);

  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.34), bodyMat);
  handle.position.set(0, 0.5, 0.16);
  g.add(handle);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.34, 24), bodyMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0, -0.72);
  g.add(barrel);

  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.06, 24), glassMat);
  glass.rotation.x = Math.PI / 2;
  glass.position.set(0, 0, -0.9);
  g.add(glass);

  const reelA = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.1, 18), trimMat);
  reelA.rotation.z = Math.PI / 2;
  reelA.position.set(-0.47, 0.1, 0.3);
  g.add(reelA);
  const reelB = reelA.clone();
  reelB.position.z = -0.3;
  g.add(reelB);

  g.userData.t3dCamRig = true;
  return g;
}

function camRigScale() {
  if (!camera || !controls) return 1;
  const d = camera.position.distanceTo(controls.target) || 1;
  // 和 3ds Max 的摄影机图标一样，屏幕上大小基本恒定
  return (d * 0.10) / 1.5;
}

function syncCamRigs() {
  if (!camRigRoot) return;

  for (let i = camRigRoot.children.length - 1; i >= 0; i--) {
    const rig = camRigRoot.children[i];
    if (rig.userData.t3dCamIndex >= cameras.length) {
      camRigRoot.remove(rig);
      rig.traverse((o) => { if (o.isMesh) o.geometry?.dispose?.(); });
    }
  }

  const scale = camRigScale();
  const target = new THREE.Vector3();

  cameras.forEach((cam, i) => {
    let rig = camRigRoot.children.find((g) => g.userData.t3dCamIndex === i);
    if (!rig) {
      rig = buildCamRig();
      rig.userData.t3dCamIndex = i;
      camRigRoot.add(rig);
    }
    rig.position.fromArray(cam.p);
    rig.scale.setScalar(scale);
    rig.lookAt(target.fromArray(cam.t));
    rig.visible = Boolean(model) && !playing && activeCam !== i;
  });
}

function pickCamRig(event) {
  if (!camRigRoot || !model || !camera) return -1;
  const rect = canvas.getBoundingClientRect();
  const mouse = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );
  const ray = new THREE.Raycaster();
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObjects(camRigRoot.children.filter((g) => g.visible), true);
  for (const hit of hits) {
    let n = hit.object;
    while (n && n.userData.t3dCamIndex === undefined) n = n.parent;
    if (n && n.userData.t3dCamIndex !== undefined) return n.userData.t3dCamIndex;
  }
  return -1;
}

/* ---------------- 演示动画时间轴 ---------------- */

function currentClip() {
  return stepAnim.get(stepKey) || null;
}

// 打开某一步时，直接摆出这一步动画的尾帧（= 按过 Play assembly 播完后的样子）。
// 只对已同步到 Play assembly 的动画生效，没同步的步骤保持原来的初始状态。
function showStepTailFrame() {
  const clip = currentClip();
  if (!clip || !Array.isArray(clip.keys) || clip.keys.length < 2) return false;
  const dur = timelineMax(clip);
  playTime = dur;
  applyFrameAt(dur);
  syncTimeUI(dur, dur);
  syncSiteTimeline(dur, dur);
  return true;
}

function timelineMax(clip) {
  if (!clip) return ANIM_MAX;
  return clip.manual ? ANIM_MAX : (clip.duration || ANIM_MAX);
}

function updateTimelineUI() {
  if (!ui) return;
  const clip = currentClip();
  const seek = ui.querySelector('.t3d-seek');
  const timeEl = ui.querySelector('.t3d-time');
  const playBtn = ui.querySelector('.t3d-play');
  const clearBtn = ui.querySelector('.t3d-anim-clear');
  const keyBtn = ui.querySelector('.t3d-key');
  if (!seek || !timeEl) return;
  const dur = timelineMax(clip);
  seek.max = String(dur);
  if (!playing && !recActive) seek.value = String(Math.min(playTime, dur));
  timeEl.textContent = `${(Number(seek.value) || 0).toFixed(1)} / ${dur.toFixed(1)}s`;
  if (playBtn) playBtn.disabled = !clip || recActive;
  if (clearBtn) clearBtn.disabled = !clip || recActive;
  if (keyBtn) keyBtn.disabled = playing || recActive;
  refreshDeleteKeyBtn();
  updateVideoUI();
  renderKeyMarkers();
}

function updateVideoUI() {
  if (!ui) return;
  const btn = ui.querySelector('.t3d-video');
  if (!btn) return;
  const clip = currentClip();
  const on = Boolean(clip && stepVideos.get(stepKey));
  btn.classList.toggle('on', on);
  btn.disabled = recActive || !clip;
  btn.textContent = on ? '🎬 已同步' : '🎬 视频保存';
  btn.title = on
    ? '本步动画已存本机并同步到页面下方的 Play assembly；改了帧后再点一次可更新'
    : '把本步保存的帧动画存到本机，并同步到页面下方的 Play assembly 按钮';
}

function syncVideoToPlay() {
  const clip = currentClip();
  if (!clip || clip.keys.length < 2) {
    setNote('本步还没有完整动画：先用「＋ 保存帧」保存至少 2 帧，再点「视频保存」。', true);
    return;
  }
  stepVideos.set(stepKey, true);
  const ok = saveEdits(true);
  updateVideoUI();
  if (!ok) {
    setNote('动画已同步到页面按钮，但写入本机失败（浏览器存储空间不足），关闭页面后会丢失。请先删掉部分帧或清理浏览器存储再点一次。', true);
    return;
  }
  setNote(`已把「${stepLabel(stepKey)}」的 ${clip.keys.length} 帧动画存到本机，并同步到页面下方的「Play assembly」；以后打开同一链接仍能播放。`);
}

// 点击页面的 Play assembly 时，改播本步同步过来的帧动画
function playSyncedVideo() {
  if (!model) return;
  if (playing) {
    stopPlayback();
    setNote('已停止播放。');
    return;
  }
  if (!layer.classList.contains('has-model')) {
    layer.classList.add('has-model');
    wrap.classList.add('t3d-has-model');
    ui.querySelector('.t3d-launch-text').textContent = '模型控制';
    resize();
  }
  if (!rafId) loop();
  startPlayback();
  setNote(`播放「${stepLabel(stepKey)}」的动画（由 Play assembly 触发）。`);
}

function installPlayBridge() {
  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('#play, #replay') : null;
    if (!btn) return;
    // 只要本步有动画帧就接管 Play assembly / 重播，不再依赖本机旧的「已同步」标记
    // （老访客的缓存里可能缺某一步的 video 标记，否则会落到原站已停用的旧播放逻辑上）
    const clip = currentClip();
    if (!clip || !clip.keys.length || !model) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (btn.id === 'replay') {
      if (playing) stopPlayback();
      playSyncedVideo();
      return;
    }
    if (!playing && !layer.classList.contains('has-model')) {
      layer.classList.add('has-model');
      wrap.classList.add('t3d-has-model');
      ui.querySelector('.t3d-launch-text').textContent = '模型控制';
      resize();
    }
    if (!playing && !rafId) loop();
    if (playing) {
      stopPlayback();
      setNote('已停止播放。');
      return;
    }
    startPlayback();
    setNote(`播放「${stepLabel(stepKey)}」的动画（由 Play assembly 触发）。`);
  }, true);

  // 拖动底部进度条 = 跳到该时间点（同步过的步骤由我们接管）
  document.addEventListener('input', (e) => {
    const tl = e.target;
    if (!tl || tl.id !== 'timeline') return;
    const clip = currentClip();
    if (!clip || !clip.keys.length || !model) return;
    e.stopImmediatePropagation();
    if (playing) stopPlayback();
    const dur = timelineMax(clip);
    const t = (Number(tl.value) || 0) / 1000 * dur;
    playTime = t;
    applyFrameAt(t);
    syncTimeUI(t, dur);
  }, true);
}

function nearestKeyIndex(clip, t) {
  if (!clip || !Array.isArray(clip.keys) || !clip.keys.length) return -1;
  let best = -1;
  let bestD = Infinity;
  clip.keys.forEach((k, i) => {
    const d = Math.abs(k.t - t);
    if (d < bestD) { bestD = d; best = i; }
  });
  return bestD <= 0.06 ? best : -1;
}

function refreshDeleteKeyBtn() {
  if (!ui) return;
  const btn = ui.querySelector('.t3d-key-del');
  const seek = ui.querySelector('.t3d-seek');
  if (!btn || !seek) return;
  if (playing || recActive) { btn.disabled = true; return; }
  btn.disabled = nearestKeyIndex(currentClip(), Number(seek.value) || 0) < 0;
}

function deleteKeyframe() {
  if (playing || recActive) return;
  const clip = currentClip();
  if (!clip || !clip.keys.length) { setNote('当前步骤还没有保存帧。', true); return; }
  const seek = ui.querySelector('.t3d-seek');
  const t = Number(seek && seek.value) || 0;
  const idx = nearestKeyIndex(clip, t);
  if (idx < 0) {
    setNote(`当前 ${t.toFixed(2)} 秒附近没有已保存的帧，可先拖动时间轴对准蓝色圆点。`, true);
    return;
  }
  const removed = clip.keys.splice(idx, 1)[0];

  if (!clip.keys.length) {
    stepAnim.delete(stepKey);
    stepVideos.delete(stepKey);
    playTime = 0;
    applyStepState();
    saveEdits(true);
    updateTimelineUI();
    syncTimeUI(0, timelineMax(null));
    setNote(`已删除 ${removed.t.toFixed(2)} 秒的帧；本步已没有保留帧，动画已移除。`);
    return;
  }

  playTime = Math.min(removed.t, timelineMax(clip));
  saveEdits(true);
  applyFrameAt(playTime);
  updateTimelineUI();
  syncTimeUI(playTime, timelineMax(clip));
  setNote(`已删除 ${removed.t.toFixed(2)} 秒的帧，其余 ${clip.keys.length} 帧保持不变。`);
}

function renderKeyMarkers() {
  if (!ui) return;
  const holder = ui.querySelector('.t3d-keys');
  if (!holder) return;
  const clip = currentClip();
  const dur = timelineMax(clip) || ANIM_MAX;
  const keys = (clip && Array.isArray(clip.keys)) ? clip.keys : [];
  holder.innerHTML = keys.map((k) => {
    const pct = Math.min(100, Math.max(0, (k.t / dur) * 100));
    return `<i style="left:${pct.toFixed(2)}%" title="${k.t.toFixed(2)}s"></i>`;
  }).join('');
}

// 页面底部可见的进度条属于原站点，播放/拖动/尾帧时同步它的值 (0–1000)
function syncSiteTimeline(time, dur) {
  const tl = document.getElementById('timeline');
  if (!tl) return;
  const v = dur > 0 ? Math.min(1000, Math.max(0, Math.round(time / dur * 1000))) : 0;
  if (tl.value !== String(v)) tl.value = String(v);
}
function setSitePlayLabel(playingNow) {
  const btn = document.getElementById('play');
  if (btn) btn.textContent = playingNow ? '⏸ Pause' : '▶ Play assembly';
}
function syncTimeUI(t, dur) {
  if (!ui) return;
  const seek = ui.querySelector('.t3d-seek');
  const timeEl = ui.querySelector('.t3d-time');
  if (!seek || !timeEl) return;
  seek.max = String(dur);
  seek.value = String(t);
  timeEl.textContent = `${t.toFixed(1)} / ${dur.toFixed(1)}s`;
  refreshDeleteKeyBtn();
}

function snapshotKey(t) {
  const clip = currentClip();
  if (!clip || !model || !camera || !controls) return;
  const parts = {};
  const rotations = {};
  const screws = [];
  meshById.forEach((m, id) => {
    if (m.userData.t3dScrew && m.visible) screws.push(id);
    const base = m.userData.t3dBase;
    if (base && m.position.distanceToSquared(base) > 1e-12) parts[id] = m.position.toArray();
    const baseQ = m.userData.t3dBaseQ;
    if (baseQ && 1 - Math.abs(m.quaternion.dot(baseQ)) > 1e-10) rotations[id] = m.quaternion.toArray();
  });
  clip.keys.push({
    t: Math.round(t * 100) / 100,
    parts,
    rotations,
    screws,
    cam: { p: camera.position.toArray(), t: controls.target.toArray() },
  });
  clip.keys.sort((a, b) => a.t - b.t);
}

function saveKeyframe() {
  if (playing || recActive) return;
  if (!model) { setNote('先上传模型，再保存帧。', true); return; }
  stopPlayback();

  let clip = currentClip();
  if (!clip) {
    clip = { duration: ANIM_MAX, manual: true, keys: [] };
    stepAnim.set(stepKey, clip);
  }
  clip.manual = true;

  const seek = ui.querySelector('.t3d-seek');
  const raw = Number(seek && seek.value);
  const t = Math.min(ANIM_MAX, Math.max(0, Math.round((isFinite(raw) ? raw : playTime) * 20) / 20));

  clip.keys = clip.keys.filter((k) => Math.abs(k.t - t) > 0.049);
  snapshotKey(t);
  playTime = t;

  saveEdits(true);
  updateTimelineUI();
  syncTimeUI(t, timelineMax(clip));

  const n = clip.keys.length;
  const screwCount = clip.keys[clip.keys.length - 1] &&
    Array.isArray(clip.keys[clip.keys.length - 1].screws)
    ? clip.keys[clip.keys.length - 1].screws.length : 0;
  const next = Math.min(ANIM_MAX, Math.round((t + 0.5) * 20) / 20);
  setNote(`已保存第 ${n} 帧（${t.toFixed(1)} 秒` +
    `${screwCount ? `，含 ${screwCount} 个 DD 螺丝` : '，无 DD 螺丝'}）。` +
    (next > t ? `已跳到 ${next.toFixed(1)} 秒，继续摆部件/视角后再点「保存帧」。` : '时间轴已到 8 秒。'));

  if (next > t) {
    playTime = next;
    syncTimeUI(next, timelineMax(clip));
  }
}

function startRecording() {
  if (!model) return;
  stopPlayback();
  recActive = true;
  recTime = 0;
  lastKeyAt = 0;
  stepAnim.set(stepKey, { duration: ANIM_MAX, keys: [] });
  snapshotKey(0);
  const btn = ui.querySelector('.t3d-rec');
  btn.classList.add('on');
  btn.textContent = '■ 停止';
  updateTimelineUI();
  syncTimeUI(0, ANIM_MAX);
  setNote('录制中：移动部件或转动视角，最长 8 秒，再点一次停止。');
}

function stopRecording() {
  if (!recActive) return;
  recActive = false;
  const clip = currentClip();
  if (clip) {
    snapshotKey(recTime);
    const last = clip.keys[clip.keys.length - 1];
    clip.duration = Math.max(1, Math.min(ANIM_MAX, Math.ceil(((last ? last.t : recTime) || 1) * 10) / 10));
  }
  syncMovesFromModel();
  syncRotationsFromModel();
  saveEdits(true);
  const btn = ui.querySelector('.t3d-rec');
  btn.classList.remove('on');
  btn.textContent = '● 录制';
  updateTimelineUI();
  syncTimeUI(clip ? (clip.duration || 0) : 0, clip ? (clip.duration || ANIM_MAX) : ANIM_MAX);
  setNote(clip ? `录制完成（${clip.duration.toFixed(1)} 秒），点 ▶ 播放。` : '录制已停止。');
}

function toggleRecording() {
  if (recActive) stopRecording();
  else startRecording();
}

const _frSeen = new Set();
const _frV1 = new THREE.Vector3();
const _frV2 = new THREE.Vector3();
const _frQ0 = new THREE.Quaternion();
const _frQ1 = new THREE.Quaternion();
const _frQ2 = new THREE.Quaternion();
const _frQ3 = new THREE.Quaternion();

function applyFrameAt(time) {
  const clip = currentClip();
  if (!clip || !clip.keys.length || !camera || !controls) return;
  if (renderer) renderer.shadowMap.needsUpdate = true;
  const keys = clip.keys;
  let k1 = keys[0];
  let k2 = keys[0];
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].t <= time) { k1 = keys[i]; k2 = keys[i + 1] || keys[i]; }
  }
  const span = k2.t - k1.t;
  const a = span > 1e-6 ? Math.min(1, Math.max(0, (time - k1.t) / span)) : 0;

  meshById.forEach((m) => {
    if (m.userData.t3dBase) m.position.copy(m.userData.t3dBase);
    if (m.userData.t3dBaseQ) m.quaternion.copy(m.userData.t3dBaseQ);
  });
  _frSeen.clear();
  for (const src of [k1.parts, k2.parts, k1.rotations, k2.rotations]) {
    if (src) for (const id in src) _frSeen.add(id);
  }
  _frSeen.forEach((id) => {
    const mesh = meshById.get(Number(id));
    if (!mesh) return;
    const base = mesh.userData.t3dBase;
    const p1 = (k1.parts && k1.parts[id]) ? _frV1.fromArray(k1.parts[id]) : base;
    const p2 = (k2.parts && k2.parts[id]) ? _frV2.fromArray(k2.parts[id]) : base;
    if (p1 && p2) mesh.position.copy(p1).lerp(p2, a);
    const baseQ = mesh.userData.t3dBaseQ || _frQ0;
    const q1 = (k1.rotations && k1.rotations[id])
      ? _frQ1.fromArray(k1.rotations[id]) : _frQ3.copy(baseQ);
    const q2 = (k2.rotations && k2.rotations[id])
      ? _frQ2.fromArray(k2.rotations[id]) : _frQ3.copy(baseQ);
    mesh.quaternion.copy(q1).slerp(q2, a);
  });

  // DD 螺丝跟帧显示：某帧保存时有螺丝，播放到该帧才出现；没有保存螺丝的帧则不显示
  if (Array.isArray(k1.screws) || Array.isArray(k2.screws)) {
    const set1 = new Set(k1.screws || []);
    const set2 = new Set(k2.screws || []);
    meshById.forEach((m, id) => {
      if (!m.userData.t3dScrew) return;
      const has1 = set1.has(id);
      const has2 = set2.has(id);
      let vis;
      if (has1 && has2) vis = true;         // 前后帧都有：一直显示
      else if (has1) vis = a < 1;           // 只在起始帧有：到下一帧时移除
      else if (has2) vis = a >= 1;          // 到目标帧才装上
      else vis = false;                     // 前后帧都没有：隐藏
      m.visible = vis;
    });
    const tobj = transform && transform.object;
    if (tobj && tobj.userData && tobj.userData.t3dScrew && !tobj.visible) {
      transform.detach();
      transform.visible = false;
    }
  }

  camera.position.fromArray(k1.cam.p).lerp(new THREE.Vector3().fromArray(k2.cam.p), a);
  controls.target.fromArray(k1.cam.t).lerp(new THREE.Vector3().fromArray(k2.cam.t), a);
  controls.update();
}

function startPlayback() {
  const clip = currentClip();
  if (!clip || !clip.keys.length) return;
  if (recActive) stopRecording();
  playing = true;
  playTime = 0;
  controls.enabled = false;
  if (transform) transform.enabled = false;
  const playBtn = ui.querySelector('.t3d-play');
  playBtn.classList.add('on');
  playBtn.textContent = '■ 停止';
  setSitePlayLabel(true);
  syncSiteTimeline(0, clip.manual ? clip.keys[clip.keys.length - 1].t : (clip.duration || ANIM_MAX));
  ui.querySelector('.t3d-rec').disabled = true;
  ui.querySelector('.t3d-key').disabled = true;
  ui.querySelector('.t3d-key-del').disabled = true;
  syncCamRigs();
  playStepNarration();
  setNote('播放中…');
}

function stopPlayback() {
  if (!playing) return;
  playing = false;
  stopListen();
  controls.enabled = true;
  if (transform) transform.enabled = clickMode === 'move' || clickMode === 'rotate';
  const playBtn = ui.querySelector('.t3d-play');
  playBtn.classList.remove('on');
  playBtn.textContent = '▶ 播放';
  setSitePlayLabel(false);
  ui.querySelector('.t3d-rec').disabled = false;
  syncCamRigs();
  updateTimelineUI();
}

function togglePlayback() {
  if (playing) stopPlayback();
  else startPlayback();
}

function seekTo(t) {
  const clip = currentClip();
  if (!clip) return;
  stopPlayback();
  playTime = t;
  applyFrameAt(t);
  syncTimeUI(t, timelineMax(clip));
}

function clearAnimation() {
  if (!stepAnim.has(stepKey)) return;
  stepAnim.delete(stepKey);
  stepVideos.delete(stepKey);
  playTime = 0;
  saveEdits(true);
  applyStepState();
  updateTimelineUI();
  setNote(`已清除「${stepLabel(stepKey)}」的动画，DD 螺丝恢复为当前步骤的常显状态。`);
}

/* ---------------- 拾取 / 选择 / 编辑 ---------------- */

function pickAt(event) {
  if (!model) return null;
  const rect = canvas.getBoundingClientRect();
  const mouse = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObject(model, true);
  for (const hit of hits) {
    if (hit.object.isMesh && hit.object.visible) return hit.object;
  }
  return null;
}

function setHighlight(mesh, on) {
  if (!mesh || !mesh.isMesh) return;
  if (on) {
    if (mesh.userData.t3dOrigMat) {
      mesh.material = mesh.userData.t3dOrigMat;
      delete mesh.userData.t3dOrigMat;
    }
    mesh.userData.t3dOrigMat = mesh.material;
    const cloneOne = (m) => {
      const c = m.clone();
      if (c.emissive) { c.emissive = new THREE.Color(0x2f6fed); c.emissiveIntensity = 0.65; }
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cloneOne) : cloneOne(mesh.material);
  } else if (mesh.userData.t3dOrigMat) {
    mesh.material = mesh.userData.t3dOrigMat;
    delete mesh.userData.t3dOrigMat;
  }
}

// 上色：基于模型原始材质克隆一份带颜色的材质，不改动其它共用材质
function applyMeshPaint(mesh, hex) {
  if (!mesh || !mesh.isMesh || !hex) return;
  if (!mesh.userData.t3dBaseMat) mesh.userData.t3dBaseMat = mesh.material;
  if (mesh.userData.t3dPaintHex === hex && mesh.userData.t3dPaintMat) {
    if (!mesh.userData.t3dOrigMat) mesh.material = mesh.userData.t3dPaintMat;
    return;
  }
  const base = mesh.userData.t3dBaseMat;
  const color = new THREE.Color(hex);
  const make = (m) => {
    const c = m.clone();
    if (c.color) c.color.copy(color);
    if (c.emissive) c.emissive.setHex(0x000000);
    c.needsUpdate = true;
    return c;
  };
  const painted = Array.isArray(base) ? base.map(make) : make(base);
  mesh.userData.t3dPaintMat = painted;
  mesh.userData.t3dPaintHex = hex;
  const wasHighlighted = Boolean(mesh.userData.t3dOrigMat);
  if (wasHighlighted) {
    mesh.material = mesh.userData.t3dOrigMat;
    delete mesh.userData.t3dOrigMat;
  }
  mesh.material = painted;
  if (wasHighlighted) setHighlight(mesh, true);
}

function clearMeshPaint(mesh) {
  if (!mesh || !mesh.isMesh) return;
  delete mesh.userData.t3dPaintHex;
  delete mesh.userData.t3dPaintMat;
  const wasHighlighted = Boolean(mesh.userData.t3dOrigMat);
  if (wasHighlighted) {
    mesh.material = mesh.userData.t3dOrigMat;
    delete mesh.userData.t3dOrigMat;
  }
  if (mesh.userData.t3dBaseMat) mesh.material = mesh.userData.t3dBaseMat;
  if (wasHighlighted) setHighlight(mesh, true);
}

function paintObject(obj, silent) {
  if (!obj || !obj.isMesh) return;
  const hex = colorEl.value;
  if (!obj.userData.t3dBaseMat) obj.userData.t3dBaseMat = obj.material;
  applyMeshPaint(obj, hex);
  let map = stepPaints.get(stepKey);
  if (!map) { map = new Map(); stepPaints.set(stepKey, map); }
  map.set(obj.userData.t3dId, hex);
  saveEdits(true);
  if (!silent) setNote(`已给该部件上色（${hex}），播放动画、切步骤和刷新后都保持。`);
}

function clearSelection() {
  selected.forEach((m) => setHighlight(m, false));
  selected.clear();
  updateSelectionUI();
  if (transform && (clickMode === 'move' || clickMode === 'rotate') && model) attachSelection();
}

function updateSelectionUI() {
  if (!ui) return;
  ui.querySelector('.t3d-selection').classList.toggle('on', selected.size > 0);
  ui.querySelector('.t3d-sel-count').textContent = String(selected.size);
  refreshRotateStepUI();
}

function toggleSelectAt(event) {
  const obj = pickAt(event);
  if (!obj) return;
  if (selected.has(obj)) {
    selected.delete(obj);
    setHighlight(obj, false);
  } else {
    selected.add(obj);
    setHighlight(obj, true);
  }
  updateSelectionUI();
  setNote(selected.size ? `已选 ${selected.size} 个部件，可批量上色或删除。` : '已取消选择。');
}

function updateMarquee(x, y, w, h) {
  if (!marqueeEl) return;
  marqueeEl.style.left = Math.min(x, x + w) + 'px';
  marqueeEl.style.top = Math.min(y, y + h) + 'px';
  marqueeEl.style.width = Math.abs(w) + 'px';
  marqueeEl.style.height = Math.abs(h) + 'px';
}

function selectInRect(x0, y0, x1, y1) {
  if (!model) return;
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
  const rect = canvas.getBoundingClientRect();
  const v = new THREE.Vector3();

  model.updateMatrixWorld(true);
  const hits = [];

  model.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const bb = o.geometry.boundingBox;
    if (!bb) return;

    let minPX = Infinity, maxPX = -Infinity, minPY = Infinity, maxPY = -Infinity, front = false;
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z);
      v.applyMatrix4(o.matrixWorld).project(camera);
      if (v.z > 1) continue;
      front = true;
      const px = (v.x * 0.5 + 0.5) * rect.width;
      const py = (-v.y * 0.5 + 0.5) * rect.height;
      minPX = Math.min(minPX, px); maxPX = Math.max(maxPX, px);
      minPY = Math.min(minPY, py); maxPY = Math.max(maxPY, py);
    }
    if (!front) return;
    if (maxPX < minX || minPX > maxX || maxPY < minY || minPY > maxY) return;
    hits.push(o);
  });

  hits.forEach((m) => { selected.add(m); setHighlight(m, true); });
  updateSelectionUI();

  if (hits.length) setNote(`框选到 ${hits.length} 个部件，可批量上色、打组或删除。`);
  else setNote('框选范围内没有部件。', true);
}

function pushHistory(entry) {
  const arr = stepHistory.get(stepKey) || [];
  arr.push(entry);
  if (arr.length > 80) arr.shift();
  stepHistory.set(stepKey, arr);
}

function undoLast() {
  if (!model) return;
  const stack = stepHistory.get(stepKey) || [];
  const act = stack.pop();
  if (!act) {
    setNote('没有可撤回的操作。', true);
    return;
  }

  if (act.type === 'dupe') {
    const list = stepDupes.get(stepKey) || [];
    act.ids.forEach((id) => {
      const m = meshById.get(id);
      if (m) {
        if (m.parent) m.parent.remove(m);
        meshById.delete(id);
      }
    });
    stepDupes.set(stepKey, list.filter((d) => !act.ids.includes(d.id)));
    syncMovesFromModel();
    saveEdits(true);
    setNote(`已撤回复制：删掉 ${act.ids.length} 个副本。`);
    return;
  }

  if (act.type === 'delete') {
    act.ids.forEach((id) => {
      const m = meshById.get(id);
      if (m) m.visible = true;
    });
    const set = stepEdits.get(stepKey) || new Set();
    act.ids.forEach((id) => set.delete(id));
    stepEdits.set(stepKey, set);

    const undo = stepUndo.get(stepKey) || [];
    if (undo.length && undo[undo.length - 1] === act.ids) undo.pop();
    stepUndo.set(stepKey, undo);

    updateStepUI();
    saveEdits(true);
    setNote(`已撤回删除：恢复 ${act.ids.length} 个部件。`);
    return;
  }

  if (act.type === 'move') {
    const m = meshById.get(act.id);
    if (!m) return;
    m.position.fromArray(act.from);
    syncMovesFromModel();
    saveEdits(true);
    setNote('已撤回上一次部件移动。');
    return;
  }

  if (act.type === 'transform') {
    const m = meshById.get(act.id);
    if (!m) return;
    m.position.fromArray(act.from);
    if (act.fromQ) m.quaternion.fromArray(act.fromQ);
    syncMovesFromModel();
    syncRotationsFromModel();
    saveEdits(true);
    setNote('已撤回该部件的移动/旋转。');
    return;
  }

  if (act.type === 'modelTransform') {
    model.position.fromArray(act.p);
    model.quaternion.fromArray(act.q);
    model.updateMatrixWorld(true);
    scheduleTransformSave();
    setNote('已撤回模型旋转/变换。');
    return;
  }

  if (act.type === 'moveMany') {
    act.items.forEach(({ id, from, fromQ }) => {
      const m = meshById.get(id);
      if (m) {
        m.position.fromArray(from);
        if (fromQ) m.quaternion.fromArray(fromQ);
      }
    });
    if (groupPivot && transform && transform.object === groupPivot) attachSelection();
    syncMovesFromModel();
    syncRotationsFromModel();
    saveEdits(true);
    setNote(`已撤回最近一次部件变换：${act.items.length} 个部件回到原位。`);
  }
}

function deleteMeshes(meshes) {
  if (!model) return;
  holeCacheModel = null;   // 部件隐藏后，它的孔位不该再吸附
  const ids = [];
  meshes.forEach((m) => {
    if (!m || !m.isMesh || m === model) return;
    m.visible = false;
    setHighlight(m, false);
    ids.push(m.userData.t3dId);
  });
  if (!ids.length) return;

  const set = stepEdits.get(stepKey) || new Set();
  ids.forEach((id) => set.add(id));
  stepEdits.set(stepKey, set);

  const undo = stepUndo.get(stepKey) || [];
  undo.push(ids);
  stepUndo.set(stepKey, undo);
  pushHistory({ type: 'delete', ids });

  clearSelection();
  updateStepUI();
  saveEdits(true);
  setNote(`已删除 ${ids.length} 个部件（${stepLabel(stepKey)}），其他步骤不受影响。`);
}

function undoDelete() {
  if (!model) return;
  const undo = stepUndo.get(stepKey) || [];
  const ids = undo.pop();
  if (!ids) return;

  const set = stepEdits.get(stepKey) || new Set();
  const byId = new Map();
  model.traverse((o) => { if (o.isMesh) byId.set(o.userData.t3dId, o); });

  ids.forEach((id) => {
    set.delete(id);
    const mesh = byId.get(id);
    if (mesh) mesh.visible = true;
  });
  stepEdits.set(stepKey, set);
  stepUndo.set(stepKey, undo);

  updateStepUI();
  saveEdits(true);
  setNote('已恢复删除的部件。');
}

function closeModel() {
  if (recActive) stopRecording();
  if (playing) stopPlayback();
  layer.classList.remove('has-model');
  wrap.classList.remove('t3d-has-model');
  ui.classList.remove('open');
  ui.querySelector('.t3d-launch-text').textContent = savedRecord ? '打开已保存的模型' : '上传 3D 模型';
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  setNote(
    savedRecord
      ? `已回到原视图。模型仍保存在本机（${savedRecord.name}），点右下角「打开已保存的模型」即可恢复。`
      : '已回到原视图。'
  );
}

// 控制帧缓冲总像素数：大屏 + 高分屏时自动降一点渲染倍率，避免显卡吃满掉帧
const MAX_FRAME_PIXELS = 2300000;
function fitPixelRatio(w, h) {
  const dpr = window.devicePixelRatio || 1;
  const cap = Math.sqrt(MAX_FRAME_PIXELS / Math.max(w * h, 1));
  return Math.max(0.75, Math.min(dpr, 1.5, cap));
}

function resize() {
  if (!renderer) return;
  const w = Math.max(wrap.clientWidth, 2);
  const h = Math.max(wrap.clientHeight, 2);
  const pr = fitPixelRatio(w, h);
  if (Math.abs(renderer.getPixelRatio() - pr) > 0.01) renderer.setPixelRatio(pr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = LENS_FOV;
  camera.updateProjectionMatrix();
  renderer.shadowMap.needsUpdate = true;
  lastInputAt = performance.now();
}

// 没有模型时的默认舞台视角（看网格），保持 200mm 焦距、只用推拉
function resetStageView() {
  if (!camera || !controls) return;
  const dist = 84;
  camera.up.set(0, 1, 0);
  camera.fov = LENS_FOV;
  controls.target.set(0, 0.2, 0);
  camera.position.copy(controls.target).addScaledVector(new THREE.Vector3(0.5, 0.42, 0.8).normalize(), dist);
  camera.near = Math.max(dist / 500, 1e-5);
  camera.far = Math.max(dist * 20, 50);
  camera.updateProjectionMatrix();
  controls.minDistance = 12;
  controls.maxDistance = 420;
  clipDist = dist;
  controls.update();
}

function panCameraByKeys(dt) {
  if (!keysHeld.size || playing || !camera || !controls) return false;
  const dirV = camera.getWorldDirection(new THREE.Vector3());
  const rightV = new THREE.Vector3().crossVectors(dirV, camera.up).normalize();
  const upV = new THREE.Vector3().crossVectors(rightV, dirV).normalize();
  const dist = camera.position.distanceTo(controls.target) || 1;
  // 200mm 长焦下按画面比例换算移动速度：约 0.6 屏/秒，远近一致
  const stepLen = dist * 0.072 * dt;
  const pan = new THREE.Vector3();
  if (keysHeld.has('w')) pan.addScaledVector(upV, stepLen);   // W 上
  if (keysHeld.has('s')) pan.addScaledVector(upV, -stepLen);  // S 下
  if (keysHeld.has('a')) pan.addScaledVector(rightV, -stepLen); // A 左
  if (keysHeld.has('d')) pan.addScaledVector(rightV, stepLen);  // D 右
  if (!pan.lengthSq()) return false;
  camera.position.add(pan);
  controls.target.add(pan);
  return true;
}

// 200mm 长焦推拉时，按当前距离动态调整近/远裁剪面：
// 靠近不穿模、拉远不裁切（焦距/FOV 始终不变）
let clipDist = 0;
function syncCameraClip() {
  if (!camera || !controls) return;
  const dist = camera.position.distanceTo(controls.target) || 1;
  if (clipDist && Math.abs(dist - clipDist) < clipDist * 0.08) return;
  clipDist = dist;
  camera.near = Math.max(dist / 500, 1e-5);
  camera.far = Math.max(dist * 20, 50);
  camera.updateProjectionMatrix();
}

// 记录最近一次交互，用来决定是否需要全速渲染；空闲时把重绘降到约 10 帧/秒
let lastInputAt = 0;
let lastIdleRender = 0;
let voiceAnchorVoice = null;
let voiceAnchorAudio = 0;
let voiceAnchorPerf = 0;
function markInput() {
  lastInputAt = performance.now();
  if (renderer) renderer.shadowMap.needsUpdate = true;
}
if (typeof window !== 'undefined') {
  ['pointerdown', 'keydown'].forEach((ev) => {
    window.addEventListener(ev, markInput, { capture: true, passive: true });
  });
}

function loop(now) {
  rafId = requestAnimationFrame(loop);
  const t = now || performance.now();
  const dt = lastTick ? Math.min((t - lastTick) / 1000, 0.1) : 0;
  lastTick = t;

  if (playing) {
    const clip = currentClip();
    if (clip && clip.keys.length) {
      const last = clip.keys[clip.keys.length - 1];
      const dur = clip.manual ? Math.max(0.1, last.t) : (clip.duration || ANIM_MAX);
      const voice = listenAudio;
      const voiceSec = voice && !voice.paused ? narrationSeconds(voice) : 0;
      const voiceLive = voiceSec > 0;
      if (voiceLive) {
        // 用高频的 requestAnimationFrame 时钟推进，音频 currentTime 只做校准：
        // 避免某些浏览器音频时间更新成块导致的动画一顿一顿
        const nowSec = t / 1000;
        const actual = voice.currentTime;
        if (voiceAnchorVoice !== voice) {
          voiceAnchorVoice = voice;
          voiceAnchorAudio = actual;
          voiceAnchorPerf = nowSec;
        }
        let cur = voiceAnchorAudio + (nowSec - voiceAnchorPerf);
        if (Math.abs(cur - actual) > 0.15) {
          voiceAnchorAudio = actual;
          voiceAnchorPerf = nowSec;
          cur = actual;
        }
        const target = Math.min(dur, cur / voiceSec * dur);
        playTime = Math.max(playTime, target);
      } else {
        voiceAnchorVoice = null;
        playTime += dt;
      }
      if (playTime >= dur) {
        playTime = dur;
        applyFrameAt(playTime);
        syncTimeUI(playTime, timelineMax(clip));
        syncSiteTimeline(playTime, dur);
        stopPlayback();
      } else {
        applyFrameAt(playTime);
        syncTimeUI(playTime, timelineMax(clip));
        syncSiteTimeline(playTime, dur);
        if (voiceLive) ui.querySelector('.t3d-time').textContent = `${voice.currentTime.toFixed(1)} / ${voiceSec.toFixed(1)}s`;
      }
    } else {
      stopPlayback();
    }
  }

  if (recActive) {
    recTime += dt;
    if (t - lastKeyAt >= 90) { lastKeyAt = t; snapshotKey(recTime); }
    if (recTime >= ANIM_MAX) {
      recTime = ANIM_MAX;
      syncTimeUI(recTime, ANIM_MAX);
      stopRecording();
    } else {
      syncTimeUI(recTime, ANIM_MAX);
    }
  }

  if (keysHeld.size && !playing) panCameraByKeys(dt);

  const busy = playing || recActive || keysHeld.size > 0 || (t - lastInputAt < 260);
  if (!busy && t - lastIdleRender < 95) return;   // 空闲降频：画面静止时不必每秒重画 60 次
  lastIdleRender = t;

  controls.update();
  syncCameraClip();
  if (renderer) renderer.shadowMap.needsUpdate = true;
  maintainPartTags();
  // 仰视时网格线在模型前面会挡住画面，相机转到地面下方就隐藏网格
  if (grid && ground) grid.visible = camera.position.y >= ground.position.y;
  renderer.render(scene, camera);
}

/* ---------------- 操作面板：DD 参考模型 / 手动安装 ---------------- */

let hwRenderer = null;
let hwScene = null;
let hwCam = null;
let hwScrew = null;
let hwSpin = null;
let hwSteelMat = null;
let hwDarkMat = null;
let hwDrag = null;
let hwFit = null;
const screwGeoCache = new Map();
let screwMatCache = null;
const stepScrews = new Map();   // stepKey -> [{ id, p:[x,y,z], type }]
let screwSeq = 9000;
const stepDupes = new Map();    // stepKey -> [{ id, src, p, q, s, paint }]：Alt+拖拽复制出的副本
let dupeSeq = 10000;

/* 五金件类型：第 10 / 20 页图纸上的全部五金（编号 + 真实规格）。
   旧版 EE 平垫 = ee、HH 平头螺丝 = hh，继续沿用旧键，已保存的步骤不受影响；
   图纸上的 EE 法兰螺栓 / HH 平垫片用 eef / hhw，避免和旧件撞键。 */
const HW_TYPES = {
  aa:  { name: 'AA 六角螺栓',  spec: 'M10 × 170 mm' },
  bb:  { name: 'BB 自攻螺丝',  spec: 'ST9.5 × 80 mm' },
  cc:  { name: 'CC 自攻螺丝',  spec: 'ST8 × 35 mm' },
  dd:  { name: 'DD 自攻螺丝',  spec: 'ST4.8 × 30 mm' },
  eef: { name: 'EE 法兰螺栓',  spec: 'M8 × 30 mm' },
  ff:  { name: 'FF 法兰螺栓',  spec: 'M8 × 55 mm' },
  gg:  { name: 'GG 法兰螺栓',  spec: 'M6 × 45 mm' },
  hhw: { name: 'HH 平垫片',    spec: 'D20 × M8 × 1.2 mm' },
  jj:  { name: 'JJ 平垫片',    spec: 'D24 × M10 × 1.2 mm' },
  kk:  { name: 'KK 六角螺母',  spec: 'M10' },
  ll:  { name: 'LL 法兰螺栓',  spec: 'M6 × 15 mm' },
  mm:  { name: 'MM 防松螺母',  spec: 'M8' },
  nn:  { name: 'NN 紧定螺钉',  spec: 'M8 × 8 mm' },
  pp:  { name: 'PP 钢钉',      spec: 'D8 × 180 mm' },
  qq:  { name: 'QQ 膨胀螺栓',  spec: 'M6 × 60 mm' },
  rr:  { name: 'RR 垫圈',      spec: 'D7–D20 × 2.0 mm' },
  ss:  { name: 'SS 自攻螺丝',  spec: 'ST4.8 × 25 mm' },
  z1:  { name: 'Z1 开口扳手',  spec: 'M6' },
  z2:  { name: 'Z2 开口扳手',  spec: 'M8' },
  z3:  { name: 'Z3 开口扳手',  spec: 'M10' },
  z4:  { name: 'Z4 内六角扳手', spec: 'M8' },
  hk:  { name: '挂钩', spec: '规格待确认' },
  // 旧版（不在第 10 页图纸上，保留给之前保存的步骤）
  short: { name: '短木螺丝', spec: 'M4 × 20 mm' },
  long:  { name: '长木螺丝', spec: 'M4 × 40 mm' },
  tnut:  { name: '四爪螺母', spec: 'M6 四爪' },
  ee:    { name: 'EE 平垫（旧）', spec: 'M4' },
  hh:    { name: 'HH 平头螺丝（旧）', spec: 'M4 × 12 mm' },
};
let screwType = 'dd';

/* 五金件比例：每个步骤各自一个比例，可 10% ~ 500%，没调过的步骤用默认值 */
const RATIO_MIN = 0.1;
const RATIO_MAX = 5;
const RATIO_STEP = 0.1;
const DEFAULT_SCREW_RATIO = 0.4;
let screwRatio = DEFAULT_SCREW_RATIO;

// 孔位吸附开关：关掉后五金件可以自由摆放，拖动 / 安装都不再自动跳到孔位
let snapEnabled = true;

function loadSnapEnabled() {
  try { snapEnabled = localStorage.getItem('t3d-snap-enabled') !== '0'; } catch (_) { snapEnabled = true; }
}

function syncSnapUI() {
  if (!ui) return;
  const cb = ui.querySelector('.t3d-snap-enabled');
  if (cb) cb.checked = snapEnabled;
  const btn = ui.querySelector('.t3d-snapall');
  if (btn) {
    btn.disabled = !snapEnabled;
    btn.title = snapEnabled
      ? '把本步所有五金件吸到最近的孔位（同类型的会自动分开到不同的孔）'
      : '孔位吸附已关闭：打开上方「孔位吸附」开关后才能一键吸附';
  }
}

function setSnapEnabled(on, silent) {
  snapEnabled = Boolean(on);
  try { localStorage.setItem('t3d-snap-enabled', snapEnabled ? '1' : '0'); } catch (_) {}
  syncSnapUI();
  if (!snapEnabled) hideSnapRing();
  if (!silent) {
    setNote(snapEnabled
      ? '已打开孔位吸附：五金件靠近孔口会自动对中、对轴。'
      : '已关闭孔位吸附：五金件可以自由摆放，拖动和安装都不会再自动跳到孔位。');
  }
  return snapEnabled;
}

// 五金件比例按步骤保存：每一步各自的比例，没调过的步骤用默认值，互不影响
function currentScrewRatio() {
  const v = stepRatios.get(stepKey);
  if (isFinite(v) && v >= RATIO_MIN && v <= RATIO_MAX) return v;
  return DEFAULT_SCREW_RATIO;
}

function typeRatio(stepKeyIn, type) {
  return currentScrewRatio();
}

function setTypeRatio(stepKeyIn, type, value) {
  // 兼容旧调用：现在比例是全局的，写进旧的按步/按类型表也不会再影响尺寸
  let m = stepTypeRatios.get(stepKeyIn);
  if (!m) { m = new Map(); stepTypeRatios.set(stepKeyIn, m); }
  m.set(type, value);
}

function loadScrewRatio() {
  screwRatio = currentScrewRatio();
}

function loadScrewType() {
  try {
    const v = localStorage.getItem('t3d-screw-type');
    if (v && HW_TYPES[v]) screwType = v;
  } catch (_) {}
}

function syncHwTypeUI() {
  if (!ui) return;
  ui.querySelectorAll('.t3d-hw-types button').forEach((b) => b.classList.toggle('active', b.dataset.hw === screwType));
  const nameEl = ui.querySelector('.t3d-hw-name');
  if (nameEl) nameEl.innerHTML = `${HW_TYPES[screwType].name} <span>${HW_TYPES[screwType].spec}</span>`;
}

function setScrewType(type, silent) {
  if (!HW_TYPES[type]) return screwType;
  screwType = type;
  try { localStorage.setItem('t3d-screw-type', type); } catch (_) {}
  // 换类型时显示这一类自己的比例，不会把上一类的比例带过来
  screwRatio = typeRatio(stepKey, type);
  updateRatioUI();
  syncHwTypeUI();
  buildHwPreviewModel(type);
  if (!silent) setNote(`当前安装：${HW_TYPES[type].name}（${HW_TYPES[type].spec}）。点「手动安装」放进当前步骤。`);
  return screwType;
}

function updateRatioUI() {
  if (!ui) return;
  const el = ui.querySelector('.t3d-ratio-val');
  if (el) el.textContent = Math.round(screwRatio * 100) + '%';
}

function applyRatioToPlaced() {
  if (!model) return;
  const s = screwLocalScale() * currentScrewRatio();
  model.traverse((m) => {
    if (!m.isMesh || !m.userData) return;
    if (!(m.userData.t3dScrew || m.userData.t3dHw)) return;
    // 本步骤的五金件本体和 Alt+拖拽出来的副本都跟着本步骤的比例
    m.scale.setScalar(s);
  });
  saveEdits(true);
}

function setScrewRatio(next, silent) {
  screwRatio = Math.min(RATIO_MAX, Math.max(RATIO_MIN, Math.round(next * 100) / 100));
  stepRatios.set(stepKey, screwRatio);
  updateRatioUI();
  applyRatioToPlaced();
  saveEdits(true);
  if (!silent) {
    setNote(`${stepLabel(stepKey)}的五金件比例 ${Math.round(screwRatio * 100)}%：只影响本步骤，其它步骤不变。`);
  }
}

function initScrewPreview(cv) {
  if (!cv || hwRenderer) return;

  hwScene = new THREE.Scene();
  hwCam = new THREE.PerspectiveCamera(30, 96 / 56, 0.1, 100);
  hwCam.position.set(0.1, 0.62, 3.85);
  hwCam.lookAt(0, 0, 0);

  hwScene.add(new THREE.HemisphereLight(0xfffdf6, 0xd8d1c1, 1.15));
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(4, 6, 5);
  hwScene.add(key);
  const rim = new THREE.DirectionalLight(0xfff6e6, 0.85);
  rim.position.set(-5, 2, -4);
  hwScene.add(rim);

  hwSteelMat = new THREE.MeshStandardMaterial({ color: 0xc6c2b7, metalness: 0.62, roughness: 0.34 });
  hwDarkMat = new THREE.MeshStandardMaterial({ color: 0x8d887d, metalness: 0.5, roughness: 0.55 });

  hwSpin = new THREE.Group();
  hwSpin.rotation.z = -Math.PI / 2;
  hwScrew = new THREE.Group();      // 拖拽旋转用的外层
  hwScrew.add(hwSpin);
  hwScrew.rotation.set(0.14, 0.5, 0.12);
  hwScene.add(hwScrew);

  hwRenderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
  hwRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  hwRenderer.setClearAlpha(0);

  cv.addEventListener('pointerdown', (e) => {
    hwDrag = [e.clientX, e.clientY];
    cv.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!hwDrag || !hwScrew) return;
    const dx = e.clientX - hwDrag[0];
    const dy = e.clientY - hwDrag[1];
    hwDrag = [e.clientX, e.clientY];
    hwScrew.rotation.y += dx * 0.012;
    hwScrew.rotation.x = Math.max(-1.1, Math.min(1.1, hwScrew.rotation.x + dy * 0.012));
    renderHwPreview();
  });
  const endDrag = () => { hwDrag = null; };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('pointerleave', endDrag);

  buildHwPreviewModel(screwType);
}

// 参考模型：按类型重建几何，并按包围盒重新取景，保证每种五金件都刚好装满预览框
function buildHwPreviewModel(type) {
  if (!hwSpin || !hwScene || !hwCam) return;
  hwSpin.traverse((o) => { if (o.isMesh && o.geometry) o.geometry.dispose(); });
  while (hwSpin.children.length) hwSpin.remove(hwSpin.children[0]);

  const inner = new THREE.Group();
  hwParts(type).forEach((p) => {
    inner.add(new THREE.Mesh(p.g, p.dark ? hwDarkMat : hwSteelMat));
  });
  const box = new THREE.Box3().setFromObject(inner);
  if (!box.isEmpty()) inner.position.sub(box.getCenter(new THREE.Vector3()));
  hwSpin.add(inner);

  // 螺丝横放（长轴沿 X）；螺母 / 垫片 / 扳手平放，从斜上方看
  const flat = type === 'tnut' || type === 'ee' || type === 'hhw' || type === 'jj' || type === 'kk'
    || type === 'rr' || type === 'mm' || type === 'nn'
    || type === 'z1' || type === 'z2' || type === 'z3' || type === 'z4';
  hwSpin.rotation.set(0, 0, flat ? 0 : -Math.PI / 2);
  hwScrew.rotation.set(0, flat ? 0.62 : 0.5, 0);
  hwScene.updateMatrixWorld(true);

  const wbox = new THREE.Box3().setFromObject(hwSpin);
  // 用真实顶点而不是包围盒角点取景：垫片这类圆环用角点会留一大圈空白
  const points = [];
  const pv = new THREE.Vector3();
  hwSpin.traverse((o) => {
    const pos = o.isMesh && o.geometry && o.geometry.attributes.position;
    if (!pos) return;
    const stride = Math.max(1, Math.floor(pos.count / 700));
    for (let i = 0; i < pos.count; i += stride) {
      pv.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      points.push(pv.clone());
    }
  });
  if (!points.length) {
    for (const x of [wbox.min.x, wbox.max.x])
      for (const y of [wbox.min.y, wbox.max.y])
        for (const z of [wbox.min.z, wbox.max.z]) points.push(new THREE.Vector3(x, y, z));
  }
  const elev = (type === 'ee' || type === 'hhw' || type === 'rr' || type === 'nn') ? 0.5
    : (type === 'jj' ? 0.5
    : (type === 'tnut' ? 0.36
    : ((type === 'kk' || type === 'mm') ? 0.44
    : ((type === 'z1' || type === 'z2' || type === 'z3') ? 0.92
    : (type === 'z4' ? 0.92 : 0.18)))));
  hwFit = {
    points,
    dir: new THREE.Vector3(0.1, elev, 1).normalize(),
    radius: wbox.getSize(new THREE.Vector3()).length() / 2 || 1,
  };
  fitHwCam();
  renderHwPreview();
}

// 以包围盒 8 个角点求最小相机距离，任意画布比例都不会裁切
function fitHwCam() {
  if (!hwCam || !hwFit) return;
  const dir = hwFit.dir;
  const v = new THREE.Vector3();
  let dist = hwFit.radius * 3.4;
  hwCam.aspect = hwCam.aspect || 1.6;
  for (let i = 0; i < 6; i++) {
    hwCam.position.copy(dir).multiplyScalar(dist);
    hwCam.lookAt(0, 0, 0);
    hwCam.updateMatrixWorld(true);
    hwCam.updateProjectionMatrix();
    let m = 0;
    for (const c of hwFit.points) {
      v.copy(c).project(hwCam);
      m = Math.max(m, Math.abs(v.x), Math.abs(v.y));
    }
    if (!(m > 0)) break;
    const next = dist * m * 1.05;
    if (Math.abs(next - dist) < dist * 0.003) { dist = next; break; }
    dist = next;
  }
  hwCam.position.copy(dir).multiplyScalar(dist);
  hwCam.lookAt(0, 0, 0);
  hwCam.updateMatrixWorld(true);
}

function renderHwPreview() {
  if (!hwRenderer || !hwScene || !hwCam) return;
  const cv = hwRenderer.domElement;
  const w = Math.round(cv.clientWidth);
  const h = Math.round(cv.clientHeight);
  if (!w || !h) return;
  if (cv.width !== Math.round(w * hwRenderer.getPixelRatio()) || cv.height !== Math.round(h * hwRenderer.getPixelRatio())) {
    hwRenderer.setSize(w, h, false);
    hwCam.aspect = w / h;
    hwCam.updateProjectionMatrix();
    fitHwCam();
  }
  hwRenderer.render(hwScene, hwCam);
}

/* --- 放进场景的 DD 螺丝（合并成单个网格，便于拖动/删除/保存） --- */

/* --- 五金件几何：DD 螺丝 / 短木螺丝 / 长木螺丝 / 四爪螺母 --- */

// 返回零件列表（几何已摆好位置）；dark = 预览里用深色材质（十字槽、螺纹孔）
function hwParts(type) {
  const parts = [];
  const add = (g, y, dark) => { if (y) g.translate(0, y, 0); parts.push({ g, dark: !!dark }); return g; };
  const thread = (count, topY, step, radius, tube, seg) => {
    for (let i = 0; i < count; i++) {
      const ring = new THREE.TorusGeometry(radius, tube, 5, seg || 16);
      ring.rotateX(Math.PI / 2);
      add(ring, topY - i * step);
    }
  };

  // 六角柱（AA 螺栓头 / BB 螺丝头 / KK 螺母），holeR 有值就是带通孔的螺母
  const hexPrism = (r, h, holeR) => {
    const shape = new THREE.Shape();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + i * Math.PI / 3;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i) shape.lineTo(x, y); else shape.moveTo(x, y);
    }
    shape.closePath();
    if (holeR) {
      const hole = new THREE.Path();
      hole.absarc(0, 0, holeR, 0, Math.PI * 2, true);
      shape.holes.push(hole);
    }
    const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 24 });
    g.rotateX(-Math.PI / 2);   // 挤出方向 +Z → +Y，和螺丝轴线一致
    g.translate(0, -h / 2, 0);
    return g;
  };

  // 把整组零件沿 Y 居中，拖动 / 旋转时枢轴落在零件中间
  const centerY = () => {
    const box = new THREE.Box3();
    parts.forEach((p) => { p.g.computeBoundingBox(); box.union(p.g.boundingBox); });
    const dy = -(box.min.y + box.max.y) / 2;
    if (dy) parts.forEach((p) => p.g.translate(0, dy, 0));
    return parts;
  };

  // 法兰六角螺栓（EE / FF / GG / LL）：法兰盘 + 六角头，螺杆朝下
  const flangeBolt = (shaftR, shaftLen, flangeR, headR, headH, threadN, pitch) => {
    add(new THREE.CylinderGeometry(shaftR, shaftR, shaftLen, 22), -shaftLen / 2);
    thread(threadN, -0.09, pitch, shaftR + 0.013, 0.038, 20);
    add(new THREE.CylinderGeometry(shaftR, shaftR * 0.78, 0.12, 22), -shaftLen - 0.06);
    const collar = 0.09;
    add(new THREE.CylinderGeometry(flangeR, flangeR, collar, 30), collar / 2);
    add(new THREE.CylinderGeometry(headR * 1.04, flangeR, 0.07, 30), collar + 0.035);
    add(hexPrism(headR, headH), collar + 0.07 + headH / 2);
    return centerY();
  };

  // 平垫圈（HH / RR）：车削圆环
  const ringWasher = (innerR, outerR, halfT) => {
    const prof = [
      new THREE.Vector2(innerR, -halfT),
      new THREE.Vector2(outerR, -halfT),
      new THREE.Vector2(outerR, halfT),
      new THREE.Vector2(innerR, halfT),
      new THREE.Vector2(innerR, -halfT),
    ];
    add(new THREE.LatheGeometry(prof, 44), 0);
    return centerY();
  };

  // 开口扳手（Z1 / Z2 / Z3）：平放，头部朝左、开口朝外
  const openWrench = (len, w, headR) => {
    const t = 0.12;
    const R = headR;
    const jawW = w * 0.62;
    const cx = -len / 2 + R;
    const phi = Math.asin(Math.min(0.92, (jawW / 2) / R));
    const xMouth = cx - Math.cos(phi) * R;   // 开口与圆环的交点
    const xSlot = cx + R * 0.42;             // 开口内端（伸进圆环里）
    const s = new THREE.Shape();
    s.moveTo(xMouth, jawW / 2);
    // 从左上沿圆环经过右侧绕到左下，得到完整的 C 形扳手头
    s.absarc(cx, 0, R, Math.PI - phi, -Math.PI + phi, true);
    s.lineTo(xSlot, -jawW / 2);
    s.lineTo(xSlot, jawW / 2);
    s.closePath();
    const head = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 28 });
    head.rotateX(-Math.PI / 2);
    head.translate(0, t / 2, 0);
    parts.push({ g: head, dark: false });
    const hx0 = xSlot - w * 0.3;
    const hLen = len / 2 - hx0;
    const handle = new THREE.BoxGeometry(hLen, t, w);
    handle.translate(hx0 + hLen / 2, t / 2, 0);
    parts.push({ g: handle, dark: false });
    return centerY();
  };

  if (type === 'hk') {
    // 挂钩：带螺纹的直杆，顶部弯成一个 J 形挂钩
    const shaftLen = 2.2;
    const shaftTop = 0.9;
    const shaftBottom = shaftTop - shaftLen;
    add(new THREE.CylinderGeometry(0.1, 0.1, shaftLen, 14), (shaftTop + shaftBottom) / 2);
    thread(9, shaftTop - 0.05, 0.22, 0.13, 0.04, 14);
    const tip = new THREE.ConeGeometry(0.1, 0.3, 14);
    tip.rotateX(Math.PI);
    add(tip, shaftBottom - 0.15);
    const R = 0.5;
    const pts = [new THREE.Vector3(0, shaftTop, 0)];
    for (let i = 0; i <= 16; i++) {
      const a = Math.PI - (i / 16) * Math.PI * 1.5;
      pts.push(new THREE.Vector3(R + R * Math.cos(a), shaftTop + R + R * Math.sin(a), 0));
    }
    parts.push({ g: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.07, 10, false), dark: false });
    return parts;
  }

  if (type === 'short' || type === 'long') {
    const long = type === 'long';
    const shaftLen = long ? 2.5 : 1.3;
    const shaftTop = 0.15;
    const shaftBottom = shaftTop - shaftLen;
    // 螺杆
    add(new THREE.CylinderGeometry(0.26, 0.26, shaftLen, 18), (shaftTop + shaftBottom) / 2);
    // 螺纹
    thread(long ? 12 : 7, shaftTop - 0.06, long ? 0.2 : 0.19, 0.268, 0.042, 18);
    // 锥形尖头
    const tip = new THREE.ConeGeometry(0.26, 0.42, 18);
    tip.rotateX(Math.PI);
    add(tip, shaftBottom - 0.21);
    // 沉头（上宽下窄）+ 平顶
    add(new THREE.CylinderGeometry(0.56, 0.26, 0.3, 24), 0.3);
    add(new THREE.CylinderGeometry(0.56, 0.56, 0.06, 24), 0.48);
    // 十字槽
    add(new THREE.BoxGeometry(0.72, 0.06, 0.13), 0.515, true);
    add(new THREE.BoxGeometry(0.13, 0.06, 0.72), 0.515, true);
    return parts;
  }

  if (type === 'hh') {
    // 旧版 HH 平头螺丝（保留给已保存的步骤）：平顶圆柱头 + 短螺杆 + 钝头
    const shaftLen = 1.05;
    const shaftTop = 0.1;
    const shaftBottom = shaftTop - shaftLen;
    add(new THREE.CylinderGeometry(0.26, 0.26, shaftLen, 20), (shaftTop + shaftBottom) / 2);
    thread(6, shaftTop - 0.05, 0.17, 0.268, 0.04, 18);
    const tip = new THREE.ConeGeometry(0.26, 0.16, 18);
    tip.rotateX(Math.PI);
    add(tip, shaftBottom - 0.08);
    // 平头：圆柱头 + 上部小倒角
    add(new THREE.CylinderGeometry(0.52, 0.52, 0.24, 28), 0.22);
    add(new THREE.CylinderGeometry(0.46, 0.52, 0.06, 28), 0.37);
    // 十字槽
    add(new THREE.BoxGeometry(0.6, 0.05, 0.12), 0.395, true);
    add(new THREE.BoxGeometry(0.12, 0.05, 0.6), 0.395, true);
    return parts;
  }

  if (type === 'ee') {
    // 旧版 EE 平垫（保留给已保存的步骤）：内孔 0.27
    const prof = [
      new THREE.Vector2(0.27, -0.05),
      new THREE.Vector2(0.5, -0.05),
      new THREE.Vector2(0.5, 0.05),
      new THREE.Vector2(0.27, 0.05),
      new THREE.Vector2(0.27, -0.05),
    ];
    add(new THREE.LatheGeometry(prof, 36), 0);
    return parts;
  }

  if (type === 'tnut') {
    // 法兰盘
    add(new THREE.CylinderGeometry(0.78, 0.78, 0.14, 28), 0.5);
    // 螺纹筒
    add(new THREE.CylinderGeometry(0.38, 0.38, 0.62, 24), 0.12);
    // 螺纹孔
    const hole = new THREE.TorusGeometry(0.3, 0.075, 8, 24);
    hole.rotateX(Math.PI / 2);
    add(hole, 0.575, true);
    // 四爪
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + i * Math.PI / 2;
      const claw = new THREE.ConeGeometry(0.16, 0.66, 4);
      claw.rotateX(Math.PI);
      claw.rotateY(a);
      claw.translate(Math.cos(a) * 0.64, 0.02, Math.sin(a) * 0.64);
      parts.push({ g: claw, dark: false });
    }
    return parts;
  }

  if (type === 'aa') {
    // AA：M10 × 170 六角螺栓 —— 长杆 + 靠尖头一段螺纹 + 顶部六角头
    const shaftLen = 5.9;
    const shaftTop = 2.73;
    const shaftBottom = shaftTop - shaftLen;
    add(new THREE.CylinderGeometry(0.26, 0.26, shaftLen, 22), (shaftTop + shaftBottom) / 2);
    thread(10, shaftBottom + 2.27, 0.25, 0.272, 0.045, 20);
    add(new THREE.CylinderGeometry(0.26, 0.19, 0.2, 22), shaftBottom - 0.1);   // 端部倒角
    add(hexPrism(0.6, 0.44), shaftTop + 0.22);
    return centerY();
  }

  if (type === 'bb') {
    // BB：ST9.5 × 80 自攻螺丝 —— 粗牙全长 + 尖头 + 带垫圈六角头
    const shaftLen = 3.55;
    add(new THREE.CylinderGeometry(0.24, 0.24, shaftLen, 20), -shaftLen / 2);
    thread(11, -0.12, 0.3, 0.252, 0.05, 18);
    const tip = new THREE.ConeGeometry(0.24, 0.5, 20);
    tip.rotateX(Math.PI);
    add(tip, -shaftLen - 0.25);
    add(new THREE.CylinderGeometry(0.56, 0.56, 0.1, 28), 0.05);   // 垫圈
    add(hexPrism(0.36, 0.3), 0.25);
    return centerY();
  }

  if (type === 'jj') {
    // JJ：D24 × M10 × 1.2 平垫片
    const prof = [
      new THREE.Vector2(0.3, -0.05),
      new THREE.Vector2(0.72, -0.05),
      new THREE.Vector2(0.72, 0.05),
      new THREE.Vector2(0.3, 0.05),
      new THREE.Vector2(0.3, -0.05),
    ];
    add(new THREE.LatheGeometry(prof, 44), 0);
    return centerY();
  }

  if (type === 'kk') {
    // KK：M10 六角螺母
    add(hexPrism(0.62, 0.44, 0.3), 0);
    return centerY();
  }

  if (type === 'cc') {
    // CC：ST8 × 35 自攻螺丝 —— 粗牙全长 + 尖头 + 扁蘑菇头 + 内六角槽（按第 10/20 页图纸）
    const shaftLen = 1.9;
    add(new THREE.CylinderGeometry(0.22, 0.22, shaftLen, 20), -shaftLen / 2);
    thread(9, -0.1, 0.2, 0.232, 0.044, 18);
    const tip = new THREE.ConeGeometry(0.22, 0.38, 20);
    tip.rotateX(Math.PI);
    add(tip, -shaftLen - 0.19);
    // 扁蘑菇头：法兰底座 + 顶部圆润倒角
    add(new THREE.CylinderGeometry(0.56, 0.56, 0.13, 28), 0.065);
    add(new THREE.CylinderGeometry(0.45, 0.56, 0.12, 28), 0.19);
    // 顶部内六角凹槽
    add(hexPrism(0.2, 0.06), 0.26, true);
    return centerY();
  }

  if (type === 'ff') {
    // FF：M8 × 55 法兰螺栓 —— 全长细密螺纹 + 平头端倒角 + 法兰盘 + 六角头
    return flangeBolt(0.24, 3.1, 0.6, 0.43, 0.34, 16, 0.19);
  }

  if (type === 'eef') {
    // 图纸 EE：M8 × 30 法兰螺栓（同 FF，但只有 30 mm）
    return flangeBolt(0.24, 1.55, 0.58, 0.4, 0.3, 9, 0.18);
  }

  if (type === 'gg') {
    // GG：M6 × 45 法兰螺栓
    return flangeBolt(0.19, 2.45, 0.47, 0.33, 0.26, 11, 0.2);
  }

  if (type === 'll') {
    // LL：M6 × 15 法兰螺栓（短）
    return flangeBolt(0.19, 0.8, 0.47, 0.33, 0.26, 3, 0.2);
  }

  if (type === 'hhw') {
    // 图纸 HH：D20 × M8 × 1.2 平垫片
    return ringWasher(0.26, 0.62, 0.05);
  }

  if (type === 'rr') {
    // RR：D7–D20 × 2.0 厚垫圈
    return ringWasher(0.23, 0.63, 0.085);
  }

  if (type === 'nn') {
    // NN：M8 × 8 紧定螺钉 —— 短圆柱 + 顶部内六角槽
    add(new THREE.CylinderGeometry(0.28, 0.28, 0.42, 24), 0);
    add(hexPrism(0.145, 0.06), 0.19, true);
    return centerY();
  }

  if (type === 'pp') {
    // PP：D8 × 180 钢钉 —— 光滑钉杆 + 平钉头 + 尖头
    const shaftLen = 6.1;
    add(new THREE.CylinderGeometry(0.13, 0.13, shaftLen, 16), -shaftLen / 2);
    const tip = new THREE.ConeGeometry(0.13, 0.5, 16);
    tip.rotateX(Math.PI);
    add(tip, -shaftLen - 0.25);
    add(new THREE.CylinderGeometry(0.3, 0.27, 0.08, 26), 0.04);
    return centerY();
  }

  if (type === 'qq') {
    // QQ：M6 × 60 膨胀螺栓 —— 套管（带压痕）+ 端部螺杆 + 六角螺母
    const bodyLen = 2.5;
    add(new THREE.CylinderGeometry(0.26, 0.22, bodyLen, 22), -bodyLen / 2);
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.TorusGeometry(0.255, 0.022, 6, 22);
      ring.rotateX(Math.PI / 2);
      add(ring, -0.45 - i * 0.42);
    }
    add(new THREE.CylinderGeometry(0.14, 0.14, 0.95, 18), 0.47);
    thread(5, 0.86, 0.16, 0.152, 0.03, 18);
    add(hexPrism(0.28, 0.24, 0.15), 0.98);
    return centerY();
  }

  if (type === 'ss') {
    // SS：ST4.8 × 25 自攻螺丝 —— 盘头 + 十字槽
    const shaftLen = 1.45;
    add(new THREE.CylinderGeometry(0.2, 0.2, shaftLen, 18), -shaftLen / 2);
    thread(7, -0.08, 0.18, 0.212, 0.04, 16);
    const tip = new THREE.ConeGeometry(0.2, 0.34, 18);
    tip.rotateX(Math.PI);
    add(tip, -shaftLen - 0.17);
    add(new THREE.CylinderGeometry(0.44, 0.4, 0.2, 26), 0.1);
    add(new THREE.BoxGeometry(0.5, 0.05, 0.1), 0.21, true);
    add(new THREE.BoxGeometry(0.1, 0.05, 0.5), 0.21, true);
    return centerY();
  }

  if (type === 'z1') return openWrench(2.2, 0.28, 0.38);
  if (type === 'z2') return openWrench(2.6, 0.34, 0.46);
  if (type === 'z3') return openWrench(3.0, 0.4, 0.54);

  if (type === 'z4') {
    // Z4：M8 内六角扳手 —— L 形，平放
    const longLen = 2.7, shortLen = 0.9, r = 0.13;
    const armA = new THREE.CylinderGeometry(r, r, longLen, 6);
    armA.rotateZ(Math.PI / 2);
    parts.push({ g: armA, dark: false });
    const armB = new THREE.CylinderGeometry(r, r, shortLen, 6);
    armB.rotateX(Math.PI / 2);
    armB.translate(-longLen / 2 + r, 0, shortLen / 2);
    parts.push({ g: armB, dark: false });
    return centerY();
  }

  if (type === 'mm') {
    // MM：M8 防松螺母 —— 下部六角螺母 + 顶部收口圆环锁紧圈（按第 10/20 页图纸）
    add(hexPrism(0.54, 0.34, 0.25), 0);
    const domeProf = [
      new THREE.Vector2(0.25, 0),
      new THREE.Vector2(0.44, 0),
      new THREE.Vector2(0.43, 0.08),
      new THREE.Vector2(0.36, 0.15),
      new THREE.Vector2(0.25, 0.15),
      new THREE.Vector2(0.25, 0),
    ];
    add(new THREE.LatheGeometry(domeProf, 36), 0.17);
    const lip = new THREE.TorusGeometry(0.295, 0.032, 8, 28);
    lip.rotateX(Math.PI / 2);
    add(lip, 0.32, true);
    return centerY();
  }

  // dd：原有 DD 螺丝
  add(new THREE.CylinderGeometry(0.3, 0.3, 2.3, 20), 0.1);
  thread(11, 1.02, 0.2, 0.305, 0.045, 16);
  add(new THREE.CylinderGeometry(0.54, 0.62, 0.1, 24), 1.2);
  add(new THREE.CylinderGeometry(0.62, 0.62, 0.26, 24), 1.36);
  add(new THREE.BoxGeometry(0.78, 0.06, 0.15), 1.5, true);
  add(new THREE.BoxGeometry(0.15, 0.06, 0.78), 1.5, true);
  return parts;
}

// 放进场景的五金件：合并成单个网格，便于拖动 / 删除 / 保存
function screwGeometry(type) {
  const key = HW_TYPES[type] ? type : 'dd';
  if (screwGeoCache.has(key)) return screwGeoCache.get(key);
  const raw = hwParts(key).map((p) => p.g);
  // 六角头 / 螺母用 ExtrudeGeometry（非索引），和车削出来的索引几何不能直接合并，
  // 先把这一组统一转成非索引再合并。
  const geos = raw.some((g) => !g.index) ? raw.map((g) => (g.index ? g.toNonIndexed() : g)) : raw;
  const merged = mergeGeometries(geos) || geos[0];
  new Set(raw.concat(geos)).forEach((g) => { if (g !== merged) g.dispose(); });
  merged.computeBoundingBox();
  screwGeoCache.set(key, merged);
  return merged;
}

/* ---------------- 孔位识别：五金件靠近孔位时自动吸附 ---------------- */

// 从模型几何里找圆孔：按“锐边闭环 + 圆拟合”识别，结果缓存在模型局部坐标
let holeCache = [];        // [{ c: Vector3, a: Vector3, r }]
let holeCacheModel = null;

function det3(m) {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

// 把一圈点拟合成圆：返回 { c, a, r }，不像圆就返回 null
function fitHoleCircle(ids, wx, maxDim) {
  const n = ids.length;
  if (n < 8) return null;
  const c = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    c.x += wx[id * 3]; c.y += wx[id * 3 + 1]; c.z += wx[id * 3 + 2];
  }
  c.multiplyScalar(1 / n);

  // Newell 法向
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const a = ids[i], b = ids[(i + 1) % n];
    const ax = wx[a * 3], ay = wx[a * 3 + 1], az = wx[a * 3 + 2];
    const bx = wx[b * 3], by = wx[b * 3 + 1], bz = wx[b * 3 + 2];
    nx += (ay - by) * (az + bz);
    ny += (az - bz) * (ax + bx);
    nz += (ax - bx) * (ay + by);
  }
  const nl = Math.hypot(nx, ny, nz);
  if (nl < 1e-9) return null;
  const axis = new THREE.Vector3(nx / nl, ny / nl, nz / nl);

  const u = Math.abs(axis.x) > 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  u.crossVectors(u, axis).normalize();
  const w = new THREE.Vector3().crossVectors(axis, u).normalize();

  const xs = new Float64Array(n), ys = new Float64Array(n);
  let maxOff = 0;
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    const dx = wx[id * 3] - c.x, dy = wx[id * 3 + 1] - c.y, dz = wx[id * 3 + 2] - c.z;
    maxOff = Math.max(maxOff, Math.abs(dx * axis.x + dy * axis.y + dz * axis.z));
    xs[i] = dx * u.x + dy * u.y + dz * u.z;
    ys[i] = dx * w.x + dy * w.y + dz * w.z;
  }

  // 最小二乘：x² + y² = A·x + B·y + C
  let Sxx = 0, Sxy = 0, Sx = 0, Syy = 0, Sy = 0, Sn = 0, Sxz = 0, Syz = 0, Sz = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i], z = x * x + y * y;
    Sxx += x * x; Sxy += x * y; Sx += x;
    Syy += y * y; Sy += y; Sn += 1;
    Sxz += x * z; Syz += y * z; Sz += z;
  }
  const M = [Sxx, Sxy, Sx, Sxy, Syy, Sy, Sx, Sy, Sn];
  const D = det3(M);
  if (Math.abs(D) < 1e-12) return null;
  const A = det3([Sxz, Sxy, Sx, Syz, Syy, Sy, Sz, Sy, Sn]) / D;
  const B = det3([Sxx, Sxz, Sx, Sxy, Syz, Sy, Sx, Sz, Sn]) / D;
  const C = det3([Sxx, Sxy, Sxz, Sxy, Syy, Syz, Sx, Sy, Sz]) / D;

  const cx = A / 2, cy = B / 2;
  const r2 = C + cx * cx + cy * cy;
  if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2);
  // 半径下限不能只看整体尺寸：立柱又高又细，会把下限抬到 6mm 以上，把真正的螺丝孔全筛掉
  const rMin = maxDim < 50 ? Math.min(maxDim * 0.003, 0.0022) : maxDim * 0.003;
  if (r < rMin || r > maxDim * 0.3) return null;

  let dev = 0;
  for (let i = 0; i < n; i++) dev = Math.max(dev, Math.abs(Math.hypot(xs[i] - cx, ys[i] - cy) - r));
  if (dev > Math.max(r * 0.12, maxDim * 0.002)) return null;
  if (maxOff > Math.max(r * 0.3, maxDim * 0.002)) return null;

  const center = c.clone().addScaledVector(u, cx).addScaledVector(w, cy);
  return { c: center, a: axis, r };
}

// 只有“往里凹”的圆环才是孔；外轮廓的凸边不算
function holeIsConcave(order, hole, emap, nor, wx) {
  const n = order.length;
  let inward = 0, outward = 0;
  for (let i = 0; i < n; i++) {
    const a = order[i], b = order[(i + 1) % n];
    const key = a < b ? a + '_' + b : b + '_' + a;
    const e = emap.get(key);
    if (!e) continue;
    const mx = (wx[a * 3] + wx[b * 3]) / 2 - hole.c.x;
    const my = (wx[a * 3 + 1] + wx[b * 3 + 1]) / 2 - hole.c.y;
    const mz = (wx[a * 3 + 2] + wx[b * 3 + 2]) / 2 - hole.c.z;
    const d = mx * hole.a.x + my * hole.a.y + mz * hole.a.z;
    const rx = mx - hole.a.x * d, ry = my - hole.a.y * d, rz = mz - hole.a.z * d;
    const rl = Math.hypot(rx, ry, rz) || 1;
    e.f.forEach((f) => {
      const dot = (nor[f * 3] * rx + nor[f * 3 + 1] * ry + nor[f * 3 + 2] * rz) / rl;
      if (dot < -0.5) inward++;
      else if (dot > 0.5) outward++;
    });
  }
  return inward > outward;
}

function detectHoles(root) {
  const found = [];
  if (!root) return found;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return found;
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;

  root.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.geometry) return;
    if (mesh.userData.t3dScrew || mesh.userData.t3dDupe) return;
    if (!mesh.visible) return;
    const geo = mesh.geometry;
    const pa = geo.attributes.position;
    if (!pa || pa.count < 9) return;
    const idx = geo.index;
    const nTri = Math.floor((idx ? idx.count : pa.count) / 3);
    if (nTri < 8) return;

    const M = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
    const v = new THREE.Vector3();
    const wx = [];
    const vid = new Int32Array(pa.count);
    const wmap = new Map();
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i).applyMatrix4(M);
      const k = Math.round(v.x * 1e4) + ',' + Math.round(v.y * 1e4) + ',' + Math.round(v.z * 1e4);
      let id = wmap.get(k);
      if (id === undefined) {
        id = wx.length / 3;
        wmap.set(k, id);
        wx.push(v.x, v.y, v.z);
      }
      vid[i] = id;
    }

    const tri = [];
    for (let t = 0; t < nTri; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const a = vid[i0], b = vid[i1], cc = vid[i2];
      if (a === b || b === cc || a === cc) continue;
      tri.push(a, b, cc);
    }
    const nf = tri.length / 3;
    if (nf < 8) return;

    // 面法向
    const nor = new Float32Array(nf * 3);
    for (let f = 0; f < nf; f++) {
      const ia = tri[f * 3], ib = tri[f * 3 + 1], ic = tri[f * 3 + 2];
      const ax = wx[ia * 3], ay = wx[ia * 3 + 1], az = wx[ia * 3 + 2];
      const bx = wx[ib * 3] - ax, by = wx[ib * 3 + 1] - ay, bz = wx[ib * 3 + 2] - az;
      const dx = wx[ic * 3] - ax, dy = wx[ic * 3 + 1] - ay, dz = wx[ic * 3 + 2] - az;
      let x = by * dz - bz * dy, y = bz * dx - bx * dz, z = bx * dy - by * dx;
      const len = Math.hypot(x, y, z) || 1;
      nor[f * 3] = x / len; nor[f * 3 + 1] = y / len; nor[f * 3 + 2] = z / len;
    }

    // 边 → 相邻面
    const emap = new Map();
    const addEdge = (a, b, f) => {
      const key = a < b ? a + '_' + b : b + '_' + a;
      let e = emap.get(key);
      if (!e) { e = { a: Math.min(a, b), b: Math.max(a, b), f: [] }; emap.set(key, e); }
      e.f.push(f);
    };
    for (let f = 0; f < nf; f++) {
      const a = tri[f * 3], b = tri[f * 3 + 1], c2 = tri[f * 3 + 2];
      addEdge(a, b, f); addEdge(b, c2, f); addEdge(c2, a, f);
    }

    // 锐边（孔口一圈都是 90° 左右的折边）
    const adj = new Map();
    const link = (a, b) => {
      let la = adj.get(a); if (!la) { la = []; adj.set(a, la); }
      let lb = adj.get(b); if (!lb) { lb = []; adj.set(b, lb); }
      la.push(b); lb.push(a);
    };
    emap.forEach((e) => {
      if (e.f.length !== 2) return;
      const f1 = e.f[0], f2 = e.f[1];
      const dot = nor[f1 * 3] * nor[f2 * 3] + nor[f1 * 3 + 1] * nor[f2 * 3 + 1] + nor[f1 * 3 + 2] * nor[f2 * 3 + 2];
      if (dot > 0.82) return;
      link(e.a, e.b);
    });

    // 连成闭环后拟合成圆
    const seen = new Set();
    adj.forEach((_, start) => {
      if (seen.has(start)) return;
      const stack = [start];
      const comp = [];
      seen.add(start);
      while (stack.length) {
        const cur = stack.pop();
        comp.push(cur);
        (adj.get(cur) || []).forEach((nb) => { if (!seen.has(nb)) { seen.add(nb); stack.push(nb); } });
      }
      if (comp.length < 8 || comp.length > 512) return;
      if (!comp.every((id) => (adj.get(id) || []).length === 2)) return;
      const order = [comp[0]];
      let prev = -1, cur = comp[0];
      for (let k = 1; k < comp.length; k++) {
        const nb = adj.get(cur);
        const nxt = nb[0] === prev ? nb[1] : nb[0];
        prev = cur; cur = nxt;
        if (cur === order[0]) break;
        order.push(cur);
      }
      if (order.length !== comp.length) return;
      const hole = fitHoleCircle(order, wx, maxDim);
      if (hole && holeIsConcave(order, hole, emap, nor, wx)) {
        hole.src = mesh.name || ('#' + mesh.userData.t3dId);
        found.push(hole);
      }
    });
  });

  // 通孔上下两圈合成一个：同轴、同心。半径可以差一些（沉孔/倒角口 + 直孔），
  // 但不能差太多；轴向隔得远（穿过两块板）就算两个孔
  const merged = [];
  found.forEach((h) => {
    const twin = merged.find((m) => Math.abs(m.a.dot(h.a)) > 0.98 &&
      Math.max(m.r, h.r) < Math.min(m.r, h.r) * 3.2 &&
      Math.abs(m.c.clone().sub(h.c).dot(h.a)) < Math.max(m.r, h.r) * 1.6 &&
      m.c.clone().sub(h.c).addScaledVector(h.a, -m.c.clone().sub(h.c).dot(h.a)).length() < Math.max(m.r, h.r) * 0.3);
    if (twin) {
      twin.c.lerp(h.c, 0.5);
      twin.r = Math.max(twin.r, h.r);
      return;
    }
    merged.push({ c: h.c.clone(), a: h.a.clone(), r: h.r, src: h.src });
  });
  return merged;
}

function ensureHoles() {
  if (!model) { holeCache = []; holeCacheModel = null; return holeCache; }
  if (holeCacheModel === model) return holeCache;
  holeCacheModel = model;
  holeCache = detectHoles(model);
  return holeCache;
}

/* ---------------- 五金件吸附：拖到孔口附近自动对中、对轴 ---------------- */

function isHwMesh(m) {
  return Boolean(m && m.isMesh && (m.userData.t3dScrew || m.userData.t3dHw));
}

// 找离五金件最近的孔（阈值跟着孔径和螺丝尺寸走）
function hwSnapTarget(mesh, holes) {
  if (!mesh || !holes || !holes.length) return null;
  const p = mesh.position;
  const size = 2.9 * Math.abs(mesh.scale.y || 1);
  let best = null, bestD = Infinity;
  holes.forEach((h) => {
    const d = h.c.distanceTo(p);
    const lim = Math.max(h.r * 3.2, size * 0.5);
    if (d <= lim && d < bestD) { bestD = d; best = h; }
  });
  return best;
}

// 把五金件对到孔上：轴线对准孔轴，头朝相机这一侧，seat 高度贴孔口
function applyHwSnap(mesh, hole) {
  if (!mesh || !hole || !model) return;
  const axis = hole.a.clone();
  const cw = hole.c.clone();
  model.localToWorld(cw);
  const aw = axis.clone().transformDirection(model.matrixWorld);
  if (camera && aw.dot(camera.position.clone().sub(cw)) < 0) axis.negate();
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
  const seat = Number(mesh.userData.t3dSeatY) || 0;
  mesh.position.copy(hole.c).addScaledVector(axis, -seat * Math.abs(mesh.scale.y || 1));
  mesh.updateMatrixWorld(true);
}

function snapHardware(list) {
  if (!snapEnabled) return 0;
  const holes = ensureHoles();
  if (!holes.length || !list || !list.length) return 0;
  let n = 0;
  list.forEach((m) => {
    const hole = hwSnapTarget(m, holes);
    if (!hole) return;
    applyHwSnap(m, hole);
    n++;
  });
  return n;
}

// 一键吸附：把本步所有五金件各自吸到最近的孔。
// 同类型的多个五金件尽量分到不同的孔（这样叠在一起的几个垫片会被拆开），
// 不同类型的可以共用同一个孔（垫片 + 螺丝照旧叠在一个孔上）。
function snapAllHardware() {
  if (!model) return 0;
  if (!snapEnabled) {
    setNote('孔位吸附已关闭：先打开「孔位吸附」开关，再点一键吸附。', true);
    return 0;
  }
  const holes = ensureHoles();
  const list = [];
  model.traverse((o) => { if (isHwMesh(o) && o.visible) list.push(o); });
  if (!list.length) {
    setNote('本步还没有五金件：先「手动安装」放几个再点全部吸附。', true);
    return 0;
  }
  if (!holes.length) {
    setNote('这个模型没识别到孔位（可能是曲面或没有通孔），暂时无法吸附。', true);
    return 0;
  }

  const scored = list.map((m) => {
    let best = Infinity, bi = 0;
    holes.forEach((h, i) => { const d = h.c.distanceTo(m.position); if (d < best) { best = d; bi = i; } });
    return { m, bi, d: best };
  }).sort((a, b) => a.d - b.d);

  const used = new Map();   // 孔序号 -> 已经放进去的五金件类型
  const undoItems = [];
  let n = 0;

  scored.forEach(({ m, bi }) => {
    const type = m.userData.t3dScrewType || 'hw';
    let idx = bi;
    const taken = used.get(idx);
    if (taken && taken.has(type)) {
      let alt = -1, altD = Infinity;
      holes.forEach((h, i) => {
        const t = used.get(i);
        if (t && t.has(type)) return;
        const d = h.c.distanceTo(m.position);
        if (d < altD) { altD = d; alt = i; }
      });
      if (alt >= 0) idx = alt;
    }
    const set = used.get(idx) || new Set();
    set.add(type);
    used.set(idx, set);

    const before = { id: m.userData.t3dId, from: m.position.toArray(), fromQ: m.quaternion.toArray() };
    applyHwSnap(m, holes[idx]);
    if (m.position.distanceToSquared(new THREE.Vector3().fromArray(before.from)) > 1e-12) undoItems.push(before);
    n++;
  });

  if (undoItems.length) pushHistory({ type: 'moveMany', items: undoItems });
  syncMovesFromModel();
  syncRotationsFromModel();
  saveEdits(true);
  return n;
}

let snapRing = null;

function ensureSnapRing() {
  if (snapRing) return snapRing;
  const g = new THREE.RingGeometry(0.78, 1, 44);
  g.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ color: 0x2f9e6a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false });
  snapRing = new THREE.Mesh(g, mat);
  snapRing.renderOrder = 999;
  snapRing.visible = false;
  snapRing.raycast = () => {};
  scene.add(snapRing);
  return snapRing;
}

// 拖动五金件时，在将要吸附的孔上画一个绿圈
function updateSnapRing() {
  if (!snapEnabled) { hideSnapRing(); return; }
  if (!model || !camera) return;
  const ring = ensureSnapRing();
  const o = transform && transform.object;
  const moveMode = transform && transform.getMode() === 'translate';
  let target = null;
  let hole = null;
  if (moveMode && isHwMesh(o)) {
    target = o;
    hole = hwSnapTarget(o, ensureHoles());
  } else if (moveMode && o === groupPivot && selected.size) {
    const hw = [...selected].filter(isHwMesh);
    if (hw.length && hw.length === selected.size) {
      target = hw[0];
      hole = hwSnapTarget(target, ensureHoles());
    }
  }
  if (!target || !hole) { ring.visible = false; return; }
  const cw = hole.c.clone();
  model.localToWorld(cw);
  const aw = hole.a.clone().transformDirection(model.matrixWorld).normalize();
  const ws = model.getWorldScale(new THREE.Vector3());
  ring.position.copy(cw);
  ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aw);
  ring.scale.setScalar(Math.max(hole.r * 1.45, 0.0001) * Math.max(ws.x, ws.y, ws.z));
  ring.visible = true;
}

function hideSnapRing() {
  if (snapRing) snapRing.visible = false;
}

// 统一基准尺寸（模型单位）：所有步骤/模型都用它算五金件大小，
// 这样同一个型号的螺栓不会因为“这一步的模型大一点/小一点”而忽大忽小。
// 取值约为本套图纸常见部件的最大边长中位数（3.2），可按整页观感微调。
const HW_REF_DIM = 3.2;

function screwLocalScale() {
  if (!model) return 1;
  const ws = new THREE.Vector3();
  model.getWorldScale(ws);
  const worldScale = Math.max(ws.x, ws.y, ws.z) || 1;
  return (HW_REF_DIM * 0.05) / 2.9 / worldScale;
}

function makePlacedScrew(type) {
  const key = HW_TYPES[type] ? type : 'dd';
  if (!screwMatCache) {
    screwMatCache = new THREE.MeshStandardMaterial({ color: 0xb9b3a6, metalness: 0.62, roughness: 0.38 });
  }
  const m = new THREE.Mesh(screwGeometry(key), screwMatCache);
  m.castShadow = true;
  m.receiveShadow = false;
  m.userData.t3dScrew = true;
  m.userData.t3dScrewType = key;
  m.userData.t3dBaseMat = screwMatCache;
  // 吸附到孔位时，这个局部高度对齐孔口：螺丝取几何中心（半入孔），垫片贴面，螺母法兰贴面
  const gb = m.geometry.boundingBox;
  const seatByType = {
    ee: gb.min.y,                 // 旧版 EE 平垫：底面贴孔口
    eef: gb.max.y - 0.46,         // 图纸 EE 法兰螺栓：法兰底面贴孔口
    ff: gb.max.y - 0.47,          // FF 法兰螺栓：法兰底面贴孔口
    gg: gb.max.y - 0.42,          // GG 法兰螺栓
    ll: gb.max.y - 0.42,          // LL 法兰螺栓
    hhw: gb.min.y,                // 图纸 HH 平垫片：底面贴孔口
    jj: gb.min.y,                 // 平垫片：底面贴孔口
    kk: gb.min.y,                 // 螺母：底面贴孔口
    rr: gb.min.y,                 // RR 厚垫圈
    mm: gb.min.y,                 // MM 防松螺母：底面贴孔口
    nn: gb.min.y,                 // NN 紧定螺钉
    z1: gb.min.y, z2: gb.min.y, z3: gb.min.y, z4: gb.min.y,   // 扳手平放
    pp: gb.max.y - 0.08,          // PP 钢钉：钉头底面贴面
    qq: gb.max.y - 0.24,          // QQ 膨胀螺栓：螺母底面贴面
    ss: gb.max.y - 0.24,          // SS 自攻螺丝：盘头底面贴孔口
    tnut: gb.max.y - 0.14,        // 四爪螺母：法兰贴孔口
    aa: gb.max.y - 0.44,          // 六角螺栓：头部底面贴孔口，螺杆朝里
    bb: gb.max.y - 0.4,           // 自攻螺丝：头部底面贴孔口，螺杆朝里
    cc: gb.max.y - 0.26,          // CC 自攻螺丝：扁头底面贴孔口，螺杆朝里
  };
  m.userData.t3dSeatY = seatByType[key] !== undefined ? seatByType[key] : (gb.min.y + gb.max.y) / 2;
  // 所有五金件共用同一个基准尺寸；比例取本步骤自己的值
  m.scale.setScalar(screwLocalScale() * currentScrewRatio());
  return m;
}

function syncStepScrews() {
  if (!model) return;
  const list = stepScrews.get(stepKey) || [];
  const want = new Set(list.map((s) => s.id));

  model.children.slice().forEach((c) => {
    if (!c.userData.t3dScrew) return;
    if (want.has(c.userData.t3dId)) return;
    model.remove(c);
    meshById.delete(c.userData.t3dId);
  });

  const have = new Set();
  model.children.forEach((c) => { if (c.userData.t3dScrew) have.add(c.userData.t3dId); });

  list.forEach((s) => {
    if (have.has(s.id)) return;
    const m = makePlacedScrew(s.type);
    m.userData.t3dId = s.id;
    m.userData.t3dBase = new THREE.Vector3().fromArray(s.p);
    m.userData.t3dBaseQ = m.quaternion.clone();
    m.position.fromArray(s.p);
    meshById.set(s.id, m);
    model.add(m);
  });
}

// Alt+拖拽复制：副本按记录重建，刷新后仍在
function syncStepDupes() {
  if (!model) return;
  const list = stepDupes.get(stepKey) || [];
  const want = new Set(list.map((d) => d.id));

  const stale = [];
  model.traverse((o) => {
    if (o.isMesh && o.userData.t3dDupe && !want.has(o.userData.t3dId)) stale.push(o);
  });
  stale.forEach((o) => {
    if (o.parent) o.parent.remove(o);
    meshById.delete(o.userData.t3dId);
  });

  const have = new Set();
  model.traverse((o) => { if (o.isMesh && o.userData.t3dDupe) have.add(o.userData.t3dId); });

  list.forEach((d) => {
    if (have.has(d.id)) return;
    const src = meshById.get(d.src);
    if (!src || !src.parent) return;
    const c = makeDupeMesh(src);
    c.userData.t3dId = d.id;
    c.position.fromArray(d.p);
    c.quaternion.fromArray(d.q);
    if (Array.isArray(d.s)) c.scale.fromArray(d.s);
    // 五金件副本跟当前步骤的比例走，避免旧存档里留下的大尺寸副本
    if (c.userData.t3dScrewType) c.scale.setScalar(screwLocalScale() * currentScrewRatio());
    c.userData.t3dBase = c.position.clone();
    c.userData.t3dBaseQ = c.quaternion.clone();
    meshById.set(d.id, c);
    src.parent.add(c);
    if (d.paint) applyMeshPaint(c, d.paint);
  });
}

function makeDupeMesh(src) {
  const base = src.userData.t3dBaseMat || src.material;
  const mat = Array.isArray(base)
    ? base.map((m) => (m && m.clone ? m.clone() : m))
    : (base && base.clone ? base.clone() : base);
  const c = new THREE.Mesh(src.geometry, mat);
  c.name = src.name || 'copy';
  c.castShadow = true;
  c.receiveShadow = false;
  c.userData.t3dDupe = true;
  c.userData.t3dBaseMat = mat;
  c.userData.t3dHw = Boolean(src.userData.t3dScrew || src.userData.t3dHw);
  c.userData.t3dScrewType = src.userData.t3dScrewType || null;   // 副本跟着原五金件的类型缩放
  c.userData.t3dSeatY = src.userData.t3dSeatY;
  return c;
}

// 用拖拽前的状态建副本：原件被拖走，副本留在原位
function takeClonePlan() {
  if (!altHeld || !model) return null;
  const objs = [];
  selected.forEach((m) => { if (m && m.isMesh && m.userData.t3dBase) objs.push(m); });
  const o = transform && transform.object;
  if (!objs.length && o && o !== model && o.isMesh && o.userData.t3dBase) objs.push(o);
  if (!objs.length) return null;
  return objs.map((m) => ({ mesh: m, p: m.position.clone(), q: m.quaternion.clone(), s: m.scale.clone() }));
}

// 拖拽结束：原件回到拖拽前的位置，拖出来的那一份作为副本留下来并保持选中
function finishClone() {
  const plan = clonePlan;
  clonePlan = null;
  if (!plan || !plan.length) return false;
  const moved = plan.some((it) => it.mesh.position.distanceToSquared(it.p) > 1e-12 || 1 - Math.abs(it.mesh.quaternion.dot(it.q)) > 1e-10);
  if (!moved) return false;

  const made = [];
  plan.forEach((it) => {
    const src = it.mesh;
    if (!src || !src.parent || !src.isMesh) return;
    const p = src.position.clone();
    const q = src.quaternion.clone();
    const s = src.scale.clone();
    src.position.copy(it.p);
    src.quaternion.copy(it.q);
    src.scale.copy(it.s);
    const c = cloneMeshAt(src, p, q, s);
    if (c) made.push(c.userData.t3dId);
  });
  if (!made.length) return false;

  syncMovesFromModel();
  syncRotationsFromModel();
  saveEdits(true);
  pushHistory({ type: 'dupe', ids: made });

  clearSelection();
  made.forEach((id) => {
    const m = meshById.get(id);
    if (!m) return;
    selected.add(m);
    setHighlight(m, true);
  });
  updateSelectionUI();
  if (transform) attachSelection();
  setNote(`已复制 ${made.length} 个部件：原件留在原位，新副本已选中，可以直接接着拖 / 旋转 / 上色（已存到当前步骤）。`);
  return true;
}

// 在指定位置生成一个副本，并写进本步的复制记录
function cloneMeshAt(src, p, q, s) {
  const id = dupeSeq++;
  const c = makeDupeMesh(src);
  c.userData.t3dId = id;
  c.position.copy(p);
  c.quaternion.copy(q);
  if (s) c.scale.copy(s);
  c.userData.t3dBase = c.position.clone();
  c.userData.t3dBaseQ = c.quaternion.clone();
  meshById.set(id, c);
  src.parent.add(c);
  const hex = (stepPaints.get(stepKey) || new Map()).get(src.userData.t3dId);
  if (hex) applyMeshPaint(c, hex);
  const list = stepDupes.get(stepKey) || [];
  list.push({ id, src: src.userData.t3dId, p: c.position.toArray(), q: c.quaternion.toArray(), s: c.scale.toArray(), paint: hex || null });
  stepDupes.set(stepKey, list);
  return c;
}

function installScrew() {
  if (!model || !controls) {
    setNote('先上传模型，再把五金件手动装进去。', true);
    return;
  }
  const pLocal = model.worldToLocal(controls.target.clone());
  const id = screwSeq++;
  const list = stepScrews.get(stepKey) || [];
  list.push({ id, p: pLocal.toArray(), type: screwType });
  stepScrews.set(stepKey, list);
  syncStepScrews();

  const m = meshById.get(id);
  let snapped = 0;
  if (m) {
    snapped = snapHardware([m]);
    if (snapped) { syncMovesFromModel(); syncRotationsFromModel(); }
    if (clickMode !== 'move' && clickMode !== 'rotate') {
      const moveBtn = ui.querySelector('.t3d-modes button[data-mode="move"]');
      if (moveBtn) moveBtn.click();
    }
    clearSelection();
    selected.add(m);
    setHighlight(m, true);
    updateSelectionUI();
    if (transform) attachSelection();
  }
  saveEdits(true);
  setNote(snapped
    ? `已放入${HW_TYPES[screwType].name}并吸附到最近的孔位（${Math.round(screwRatio * 100)}%）：拖动箭头可微调，靠近其它孔口会再次吸附。`
    : (!snapEnabled
      ? `已放入${HW_TYPES[screwType].name}（${Math.round(screwRatio * 100)}%，当前步骤）：孔位吸附已关闭，可自由摆放，Delete 删除。`
      : `已放入${HW_TYPES[screwType].name}（${Math.round(screwRatio * 100)}%，当前步骤）：拖到孔口附近会自动吸附，Delete 删除。`));
}

/* ---------------- 快捷键：摄影机平移 / 删除 ---------------- */

function installHotkeys() {
  window.addEventListener('keydown', (e) => {
    if (!ui || !model || !camera) return;
    const el = e.target;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;

    const k = String(e.key || '').toLowerCase();

    if (k === 'alt') { altHeld = true; return; }

    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === 'z') {
      if (playing || recActive) return;
      e.preventDefault();
      undoLast();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (k === 'delete') {
      if (playing) return;
      if (selected.size) {
        e.preventDefault();
        deleteMeshes([...selected]);
        return;
      }
      if (activeCam >= 0) {
        e.preventDefault();
        deleteCamera();
      }
      return;
    }

    if (k === 'w' || k === 'a' || k === 's' || k === 'd') {
      if (!model) return;
      keysHeld.add(k);
      e.preventDefault();
    }
  });

  window.addEventListener('keyup', (e) => {
    const k = String(e.key || '').toLowerCase();
    if (k === 'alt') { altHeld = false; return; }
    if (!keysHeld.has(k)) return;
    keysHeld.delete(k);
    if (!keysHeld.size) persistActiveCam();
  });

  window.addEventListener('blur', () => {
    altHeld = false;
    if (!keysHeld.size) return;
    keysHeld.clear();
    persistActiveCam();
  });

  // 松手时如果 Alt 没按着，就清掉复制状态，避免下一次普通拖拽误复制
  window.addEventListener('pointerup', (e) => {
    if (!e.altKey) altHeld = false;
  });
}

/* ---------------- 默认内容：新访问者按步骤按需下载模型，不再整包导入 34 MB 存档 ---------------- */
const SEED_VERSION = '20261231-archive2';
const MANIFEST_URL = '/g/t1h010201001/models/index.json';
const MANIFEST_DONE_KEY = 't3d-manifest-steps';
let manifestPromise = null;

function loadManifest() {
  if (!manifestPromise) {
    manifestPromise = fetch(MANIFEST_URL, { cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .catch((e) => { manifestPromise = null; throw e; });
  }
  return manifestPromise;
}

function manifestDoneSet() {
  try {
    const o = JSON.parse(localStorage.getItem(MANIFEST_DONE_KEY) || '{}');
    return o && typeof o === 'object' ? o : {};
  } catch (_) { return {}; }
}

function markManifestDone(key) {
  try {
    const o = manifestDoneSet();
    if (o[key]) return;
    o[key] = 1;
    localStorage.setItem(MANIFEST_DONE_KEY, JSON.stringify(o));
  } catch (_) {}
}

// 编辑数据只补本机没有的步骤，不覆盖访问者自己做过的修改
function mergeSeedEdits(local, value) {
  const out = local && typeof local === 'object' ? local : { v: 2 };
  if (!out.v) out.v = 2;
  Object.entries(value || {}).forEach(([bucket, sv]) => {
    if (bucket === 'v') return;
    if (sv && typeof sv === 'object' && !Array.isArray(sv)) {
      out[bucket] = out[bucket] && typeof out[bucket] === 'object' ? out[bucket] : {};
      Object.entries(sv).forEach(([sk, v]) => { if (out[bucket][sk] === undefined) out[bucket][sk] = v; });
    } else if (out[bucket] === undefined) {
      out[bucket] = sv;
    }
  });
  return out;
}

// 首次访问把编辑数据和五金件设置写进本机；模型在切到对应步骤时再单独下载
function seedManifestData(m) {
  try { if (localStorage.getItem('t3d-seed') === SEED_VERSION) return; } catch (_) { return; }
  try { localStorage.setItem('t3d-seed', SEED_VERSION); } catch (_) {}
  const prefix = 't3d-edits:' + location.pathname + ':';
  Object.entries(m.edits || {}).forEach(([name, value]) => {
    const key = prefix + name;
    let local = null;
    try { local = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) {}
    try { localStorage.setItem(key, JSON.stringify(mergeSeedEdits(local, value))); } catch (_) {}
  });
  if (m.prefs && typeof m.prefs === 'object') {
    try { if (m.prefs.screwType) localStorage.setItem('t3d-screw-type', String(m.prefs.screwType)); } catch (_) {}
    try { if (m.prefs.screwRatio) localStorage.setItem('t3d-screw-ratio', String(m.prefs.screwRatio)); } catch (_) {}
  }
}

// 取某一步的模型记录；本机已有或该步已处理过（包括用户手动清空）返回 null。
// 下载失败会抛错，由调用方提示并允许下次重试。
async function fetchManifestStep(key) {
  if (manifestDoneSet()[key]) return null;
  const m = await loadManifest();
  if (!m || !m.steps || !m.steps[key]) return null;
  seedManifestData(m);
  const s = m.steps[key];
  const cache = new Map();
  const getBlob = (rel) => {
    if (cache.has(rel)) return cache.get(rel);
    const p = fetch(new URL(rel, location.href))
      .then((r) => {
        if (!r.ok) throw new Error(rel + ' HTTP ' + r.status);
        return r.blob();
      });
    cache.set(rel, p);
    return p;
  };
  const getFileList = async (list, logicalName) => {
    const out = [];
    let first = true;
    for (const rel of list || []) {
      const blob = await getBlob(rel);
      const base = String(rel).split('/').pop();
      // 主模型沿用原来的模型名（编辑数据按模型名存），其余保持文件名
      out.push({ name: first && logicalName ? logicalName : base, type: blob.type || 'model/gltf-binary', blob });
      first = false;
    }
    return out;
  };
  const files = await getFileList(s.files, s.name);
  const models = [];
  for (const sub of s.models || []) {
    const list = await getFileList(sub.files, sub.name || s.name);
    if (list.length) models.push({ name: sub.name || s.name || list[0].name, files: list });
  }
  if (!files.length && models.length) files.push(...models[0].files);
  if (!files.length) return null;
  const name = s.name || files[0].name;
  if (!models.length) models.push({ name, files });
  const rec = {
    name,
    size: files.reduce((a, f) => a + (f.blob.size || 0), 0),
    savedAt: Date.now(),
    files,
    models,
    tf: s.tf || null,
  };
  try { await dbPut(modelStoreKey(key), rec); } catch (_) {}
  markManifestDone(key);
  return rec;
}

/* ---------------- 启动 ---------------- */
injectStyle();
installHotkeys();
installPlayBridge();
loadScrewRatio();
loadScrewType();
loadSnapEnabled();

// 调试入口：只有网址带 ?t3ddebug=1 时才暴露，正常使用完全不受影响
if (/[?&]t3ddebug=1/.test(location.search)) {
  window.__t3d = {
    get model() { return model; },
    get transform() { return transform; },
    get stepMoves() { return stepMoves; },
    get stepAnim() { return stepAnim; },
    get stepRotations() { return stepRotations; },
    get cameras() { return cameras; },
    get activeCam() { return activeCam; },
    get keysHeld() { return [...keysHeld]; },
    pan(dt) { return panCameraByKeys(dt || 0.1); },
    get hw() { return hwScrew ? { cam: hwCam, screw: hwScrew, render: renderHwPreview } : null; },
    get screwRatio() { return screwRatio; },
    setScrewRatio(v) { setScrewRatio(v, true); },
    get screwType() { return screwType; },
    setFileMode(m) { fileMode = m; return fileMode; },
    get modelCount() { return modelCount(); },
    buildArchive,
    exportArchive,
    importArchiveFile,
    setScrewType(v) { return setScrewType(v, true); },
    saveKeyframe() { saveKeyframe(); },
    get camRigs() {
      return camRigRoot ? camRigRoot.children.map((g) => ({
        i: g.userData.t3dCamIndex, visible: g.visible, pos: g.position.toArray(),
      })) : [];
    },
    render() { if (renderer && scene && camera) { renderer.render(scene, camera); return true; } return false; },
    get camera() { return camera; },
    get controls() { return controls; },
    get groups() { return stepGroups.get(stepKey) || []; },
    get selectedIds() { return [...selected].map((m) => m.userData.t3dId); },
    selectByIds(ids) {
      clearSelection();
      (ids || []).forEach((id) => {
        const m = meshById.get(Number(id));
        if (m && m.visible) { selected.add(m); setHighlight(m, true); }
      });
      updateSelectionUI();
      if ((clickMode === 'move' || clickMode === 'rotate') && transform && model) attachSelection();
      return selected.size;
    },
    groupFromSelection() { makeGroupFromSelection(); return stepGroups.get(stepKey) || []; },
    setClickMode(v) { clickMode = v; return clickMode; },
    beginMultiDrag() { startMultiDrag(); return Boolean(multiDrag); },
    movePivot(dx, dy, dz) {
      if (!groupPivot || !multiDrag) return false;
      groupPivot.position.x += dx || 0;
      groupPivot.position.y += dy || 0;
      groupPivot.position.z += dz || 0;
      applyMultiDrag();
      return true;
    },
    endMultiDrag() { endMultiDrag(); return true; },
    get history() { return stepHistory.get(stepKey) || []; },
    holes() { return ensureHoles().map((h) => ({ c: h.c.toArray(), a: h.a.toArray(), r: h.r, src: h.src })); },
    snapAll() { return snapAllHardware(); },
    copyPrev() { return copyPreviousStep(); },
    currentStep() { return stepKey; },
  };
}

function sameModelRecord(a, b) {
  if (!a || !b) return false;
  return a.name === b.name && a.size === b.size;
}

// 清空舞台：当前步骤没有模型时使用
function clearStage() {
  if (recActive) stopRecording();
  if (playing) stopPlayback();
  clearSelection();
  disposeModel();
  meshById.clear();
  modelKey = '';
  stepEdits.clear();
  stepUndo.clear();
  stepHistory.clear();
  stepMoves.clear();
  stepRotations.clear();
  stepPaints.clear();
  stepAnim.clear();
  stepVideos.clear();
  stepRatios.clear();
  stepTypeRatios.clear();
  stepViews.clear();
  stepScrews.clear();
  stepGroups.clear();
  screwSeq = 9000;
  groupSeq = 1;
  cameras = [];
  activeCam = -1;
  playTime = 0;
  savedRecord = null;
  if (transform) { transform.detach(); transform.visible = false; }
  if (layer) layer.classList.remove('has-model');
  if (wrap) wrap.classList.remove('t3d-has-model');
  if (fileNameEl) { fileNameEl.textContent = ''; fileNameEl.classList.remove('on'); }
  // 空舞台：恢复默认网格与视角，保持统一的模型控制界面
  if (grid) buildGround(2.2);
  resetStageView();
  if (ui) {
    ui.classList.remove('open');
    const launchText = ui.querySelector('.t3d-launch-text');
    if (launchText) launchText.textContent = '上传 3D 模型';
  }
  renderCameras();
  syncCamRigs();
  updateSavedUI();
  updateStepUI();
  updateTimelineUI();
}

// 按当前步骤载入对应的模型（各步骤模型完全独立）
async function loadStepModel() {
  const key = stepKey;
  let rec = await dbGet(modelStoreKey(key)).catch(() => null);
  if (!rec) {
    try { rec = await fetchManifestStep(key); }
    catch (e) {
      if (stepKey !== key) return;
      if (model || savedRecord) clearStage();
      savedRecord = null;
      updateSavedUI();
      updateStepUI();
      updateTimelineUI();
      setNote(`${stepLabel(key)}的模型下载失败：${e && e.message ? e.message : e}。请检查网络后重试。`, true);
      return;
    }
  }
  if (stepKey !== key) return;

  if (!rec || !Array.isArray(rec.files) || !rec.files.length) {
    if (model || savedRecord) clearStage();
    savedRecord = null;
    updateSavedUI();
    updateStepUI();
    updateTimelineUI();
    setNote(`${stepLabel(stepKey)}还没有模型：点「选择文件」上传本步的 .glb / .gltf，其它步骤的模型不受影响。`);
    return;
  }

  if (model && sameModelRecord(savedRecord, rec)) {
    savedRecord = rec;
    if (Array.isArray(rec.tf && rec.tf.p)) {
      model.position.fromArray(rec.tf.p);
      if (Array.isArray(rec.tf.q) && rec.tf.q.length === 4) model.quaternion.fromArray(rec.tf.q);
      model.updateMatrixWorld(true);
    }
    applyStepState();
    viewReady = false;
    applyView(stepViews.get(stepKey));
    viewReady = true;
    updateSavedUI();
    setNote(`已切到${stepLabel(stepKey)}（${rec.name}）。`);
    return;
  }

  const files = rec.files
    .filter((f) => f && f.blob)
    .map((f) => new File([f.blob], f.name, { type: f.type || '' }));
  if (!files.length) return;
  savedRecord = rec;
  updateSavedUI();
  loadFiles(files, { restore: true, switching: true, tf: rec.tf, extras: extraModelsOf(rec) });
}

/* ---------------- 移动部件标识 + 步骤语音（Zira） ---------------- */

let partTagHost = null;
let partTagItems = [];
let partTagFor = null;
let listenAudio = null;

function movingMeshesOfStep() {
  const ids = new Set([
    ...((stepMoves.get(stepKey) || new Map()).keys()),
    ...((stepRotations.get(stepKey) || new Map()).keys()),
  ]);
  const clip = currentClip();
  if (clip && Array.isArray(clip.keys)) {
    clip.keys.forEach((k) => Object.keys(k.parts || {}).forEach((id) => ids.add(id)));
  }
  const out = [];
  ids.forEach((id) => {
    const m = meshById.get(Number(id));
    if (m && m.isMesh) out.push(m);
  });
  return out;
}

// 每步一个标识，文字取自说明书该步的部件编号和名称
const PART_TAG_TEXT = {
  1: '20 · Post · A2 · Base plate',
  2: 'C1 · Post brackets',
  3: '42 / 44 · Long beams',
  4: '41 / 43 · Short beams · B1',
  5: 'B3 · Frame brace',
  6: 'B2 · Corner post (upper)',
  7: 'B2 · Corner post (lower)',
  8: '21 / 22 · Eave plates',
  9: 'F / F1 / F2 · Wall panels',
  10: 'H · Panels',
  11: 'C2 / G · Trims',
  12: 'Panel seams',
  13: 'J · Panels · K · Cap',
  14: 'P / P1 · Corners',
  15: 'E / E1 · Panels',
  16: 'D · Roof panels',
  17: 'C2 · Re-lock',
  18: 'R8 · Roof start',
  19: 'R7 / R9 · Roof',
  20: 'N · Hangers',
  21: 'M / L · Ridge',
  22: 'R3 · Roof',
  23: 'R2 / R4 · Rafters',
  24: 'R1 / R5 · Rafters',
  25: 'R / R6 · Roof',
  26: 'Q · Roof panels',
};

function rebuildPartTags() {
  const key = model ? stepKey + '|' + model.uuid : 'none';
  if (!partTagHost || partTagHost.parentNode !== layer) {
    partTagHost = document.createElement('div');
    partTagHost.className = 't3d-ptags';
    layer.appendChild(partTagHost);
  }
  partTagHost.innerHTML = '';
  partTagItems = [];
  const text = PART_TAG_TEXT[Number(String(stepKey).replace('step', ''))];
  if (model && text) {
    let members = movingMeshesOfStep();
    if (!members.length) {
      members = [];
      model.traverse((o) => { if (o.isMesh && o.visible) members.push(o); });
    }
    const el = document.createElement('div');
    el.className = 't3d-ptag';
    el.textContent = text;
    partTagHost.appendChild(el);
    // 预存每个部件的本地中心点，每帧只做矩阵变换，不再反复算包围盒
    const items = members.map((m) => {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      return { m, c: m.geometry.boundingBox.getCenter(new THREE.Vector3()) };
    });
    partTagItems.push({ el, members: items, lastX: NaN, lastY: NaN });
  }
  partTagFor = key;
}

const _ptCenter = new THREE.Vector3();
const _ptSum = new THREE.Vector3();

function updatePartTags() {
  if (!partTagItems.length || !camera || !canvas) return;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  partTagItems.forEach((it) => {
    _ptSum.set(0, 0, 0);
    let n = 0;
    for (let i = 0; i < it.members.length; i++) {
      const mem = it.members[i];
      const m = mem.m;
      if (!m.parent || !m.geometry) continue;
      _ptCenter.copy(mem.c).applyMatrix4(m.matrixWorld);
      _ptSum.add(_ptCenter);
      n++;
    }
    if (!n) { if (it.el.style.display !== 'none') it.el.style.display = 'none'; return; }
    _ptSum.multiplyScalar(1 / n).project(camera);
    if (_ptSum.z > 1 || _ptSum.z < -1) { if (it.el.style.display !== 'none') it.el.style.display = 'none'; return; }
    if (it.el.style.display !== '') it.el.style.display = '';
    const x = Math.round(Math.min(w - 70, Math.max(70, (_ptSum.x + 1) / 2 * w)) * 2) / 2;
    const y = Math.round(Math.min(h - 30, Math.max(44, (1 - _ptSum.y) / 2 * h)) * 2) / 2;
    if (x === it.lastX && y === it.lastY) return;
    it.lastX = x;
    it.lastY = y;
    it.el.style.transform = 'translate(' + x + 'px,' + y + 'px) translate(-50%,-125%)';
  });
}

function stopListen() {
  if (listenAudio) { listenAudio.pause(); listenAudio = null; }
}

// 各步语音的时长（秒），与 audio/step-NN.mp3 一一对应；浏览器读不到时长时用它
const NARRATION_SEC = {
  1: 22.95, 2: 8.22, 3: 7.22, 4: 7.05, 5: 6.22, 6: 6.58, 7: 7.05, 8: 7.6, 9: 7.2, 10: 6.63,
  11: 5.13, 12: 5.17, 13: 5.17, 14: 4.92, 15: 4.97, 16: 5.92, 17: 5.33, 18: 4.83, 19: 4.8, 20: 5.38,
  21: 4.42, 22: 4.28, 23: 5.22, 24: 5.97, 25: 4.53, 26: 6.3,
};

function narrationSeconds(a) {
  if (isFinite(a.duration) && a.duration > 0) return a.duration;
  return NARRATION_SEC[Number(String(stepKey).replace('step', ''))] || 0;
}

function playStepNarration() {
  stopListen();
  if (!/^step\d+$/.test(stepKey)) return;
  const n = String(Number(String(stepKey).replace('step', ''))).padStart(2, '0');
  const a = new Audio('/g/t1h010201001/audio/step-' + n + '.mp3');
  a.preload = 'auto';
  a.onended = () => { if (listenAudio === a) listenAudio = null; };
  listenAudio = a;
  a.play().catch(() => { if (listenAudio === a) listenAudio = null; });
}

function maintainPartTags() {
  if (!layer) return;
  const key = model ? stepKey + '|' + model.uuid : 'none';
  if (partTagFor !== key) rebuildPartTags();
  updatePartTags();
}

function watchStep() {
  const next = readStepKey();
  if (next === stepKey) return;
  if (recActive) stopRecording();
  if (playing) stopPlayback();
  stopListen();
  if (model) {
    syncMovesFromModel();
    syncRotationsFromModel();
    saveEdits(true);
  }
  stepKey = next;
  lastInputAt = performance.now();   // 切步骤后先全速渲染一阵，避免新视角延迟出现
  loadStepModel();
}

function boot() {
  if (mount()) {
    // 老访客的模型已在浏览器 IndexedDB 里时不会再走 fetchManifestStep，这里主动补一次
    // 缺失的编辑/同步标记（只补缺的步骤，不覆盖访客自己的修改）
    loadManifest().then(seedManifestData).catch(() => {});
    restoreSavedModel();
    setInterval(() => {
      const host = document.querySelector('.canvas-wrap');
      if (!host) return;
      if (host !== wrap || !host.contains(layer) || !host.contains(ui)) mount();
      watchStep();
    }, 500);
  } else {
    setTimeout(boot, 250);
  }
}

boot();

// 步骤说明、注意事项文字可直接编辑；修改保存在本浏览器，刷新后保留，清空即恢复原文
(function () {
  const EDIT_KEY = 't3d-body-edits-v1';
  const SEL = '.sidebar p.body, .sidebar .callout';
  const BODY = '.sidebar [data-editable]';
  const SEED_TEXT = {
    '1|body': 'Slide spike cap A1 up over the bottom end of post 20 in the direction shown in the diagram. Place spike plate A2 at the bottom of the post so that its four tabs wrap around the post. Drive four self-tapping screws DD through the holes in the tabs into the post. Finally, push A1 down so that it covers A2 and the screws. Install all four posts the same way.',
    '1|callout': 'A1 must be slipped on before A2 is installed; push A1 down to cover only after A2 and DD are fixed. All four tabs of spike plate A2 must wrap around the post, and the plate must sit flush against the bottom of the post.',
  };
  const readEdits = () => { try { return JSON.parse(localStorage.getItem(EDIT_KEY) || '{}'); } catch (e) { return {}; } };
  const writeEdits = (m) => { try { localStorage.setItem(EDIT_KEY, JSON.stringify(m)); } catch (e) {} };
  const stepNumOf = (sb) => {
    const k = sb.querySelector('.kicker');
    const m = k && /STEP\s+(\d+)/.exec(k.textContent);
    return m ? String(Number(m[1])) : null;
  };
  const partOf = (el) => (el.matches('p.body') ? 'body' : 'callout');
  function prepare() {
    const sb = document.querySelector('.sidebar');
    if (!sb) return;
    const step = stepNumOf(sb);
    if (!step) return;
    sb.querySelectorAll(SEL).forEach((el) => {
      const tag = step + '|' + partOf(el);
      if (el.dataset.editable === tag) return;
      if (el.matches('.callout')) {
        const prev = el.previousElementSibling;
        if (!(prev && prev.classList.contains('note-label'))) {
          const h = document.createElement('h3');
          h.className = 'section-heading note-label';
          h.textContent = 'Notes';
          el.before(h);
        }
        const plain = el.textContent.replace(/^\s*Notes\s*[:：]\s*/i, '');
        if (plain !== el.textContent) el.textContent = plain;
      }
      el.dataset.orig = SEED_TEXT[tag] || el.textContent;
      el.dataset.editable = tag;
      const edits = readEdits();
      let saved = edits[tag];
      if (saved === undefined && tag.endsWith('|body')) saved = edits[step];
      if (saved === undefined) saved = SEED_TEXT[tag];
      if (typeof saved === 'string' && saved.trim()) el.textContent = saved;
      el.contentEditable = 'true';
      el.spellcheck = false;
      el.title = '点击即可修改';
    });
  }
  document.addEventListener('input', (e) => {
    const el = e.target.closest && e.target.closest(BODY);
    if (!el) return;
    const m = readEdits();
    const text = el.textContent.trim();
    const tag = el.dataset.editable;
    if (text) m[tag] = text; else delete m[tag];
    if (tag.endsWith('|body')) delete m[tag.split('|')[0]];
    writeEdits(m);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.closest && e.target.closest(BODY)) e.preventDefault();
  });
  document.addEventListener('paste', (e) => {
    if (!(e.target.closest && e.target.closest(BODY))) return;
    e.preventDefault();
    const t = (e.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, t.replace(/\s+/g, ' '));
  });
  document.addEventListener('focusout', (e) => {
    const el = e.target.closest && e.target.closest(BODY);
    if (!el || el.textContent.trim()) return;
    el.textContent = el.dataset.orig;
    const m = readEdits();
    delete m[el.dataset.editable];
    writeEdits(m);
  }, true);
  let raf = 0;
  const schedule = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; prepare(); });
  };
  const start = () => {
    new MutationObserver(schedule).observe(document.getElementById('app') || document.body, { childList: true, subtree: true });
    prepare();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();