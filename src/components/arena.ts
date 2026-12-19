/**
 * The 3D leaderboard stage. Loaded only on the WhatsAppers page, as three.js is large.
 * Everything it shows is also in the ordinary list below it, which is what screen readers use.
 */
import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, ConeGeometry, CylinderGeometry, DirectionalLight, Group, HemisphereLight,
  InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, Points, PointsMaterial,
  Raycaster, Scene, Sprite, SpriteMaterial, SRGBColorSpace, Texture, TextureLoader, TorusGeometry, Vector2, WebGLRenderer, type Material,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Leader } from "@/lib/domain";
import { initials } from "@/lib/format";
import { photoUrl } from "@/lib/images";

const METALS = ["#ffc83d", "#cfd8e3", "#d98a4e"];
const HEIGHTS = [3.1, 2.2, 1.5], XS = [0, -2.55, 2.55], COINS = 90;
const RUNNERS = 7;

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext("2d")!);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const face = (text: string, background: string) => canvasTexture(256, 256, (c) => {
  const g = c.createRadialGradient(100, 80, 10, 128, 128, 170);
  g.addColorStop(0, background); g.addColorStop(1, "#0d1a10");
  c.fillStyle = g; c.fillRect(0, 0, 256, 256);
  c.fillStyle = "#f2f6f1"; c.font = "800 104px system-ui"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(text, 128, 136);
});
const label = (title: string, sub: string, mine: boolean) => canvasTexture(512, 160, (c) => {
  c.textAlign = "center";
  c.fillStyle = mine ? "#35551fee" : "#0b140ee0";
  c.beginPath(); c.roundRect(16, 8, 480, 144, 36); c.fill();
  c.strokeStyle = mine ? "#a4f54b" : "#65855688"; c.lineWidth = 4; c.stroke();
  c.fillStyle = "#f2f6f1"; c.font = "800 52px system-ui"; c.fillText(title.length > 15 ? `${title.slice(0, 14)}…` : title, 256, 72, 450);
  c.fillStyle = "#a4f54b"; c.font = "700 36px system-ui"; c.fillText(sub, 256, 124, 450);
});

interface Player { id: string; group: Group; medal: Group; face: MeshBasicMaterial; rim: MeshStandardMaterial; tag: Sprite; rank: number; look: string; photo: string | null; bob: number }

export function createArena(host: HTMLElement, options: { still: boolean; onPick: (id: string) => void }) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, innerWidth < 700 ? 1.5 : 2));
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.append(renderer.domElement);
  const scene = new Scene(), camera = new PerspectiveCamera(36, 1, 0.1, 80), world = new Group();
  const pmrem = new PMREMGenerator(renderer), env = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.85;
  scene.add(world, new HemisphereLight("#cfe8c8", "#0a120b", 0.7));
  const key = new DirectionalLight("#fff3d6", 2.2); key.position.set(4, 9, 8); scene.add(key);
  const green = new PointLight("#a4f54b", 60, 20); green.position.set(-6, 3, 2); scene.add(green);
  const fire = new PointLight("#ff8a2a", 45, 22); fire.position.set(5, 5, -5); scene.add(fire);

  /* Stage */
  const dark = new MeshStandardMaterial({ color: "#121b14", metalness: 0.75, roughness: 0.38 });
  const neon = new MeshBasicMaterial({ color: "#a4f54b" });
  const stage = new Mesh(new CylinderGeometry(6.6, 7, 0.5, 72), dark); stage.position.y = -0.25; world.add(stage);
  for (const [radius, tube] of [[6.62, 0.045], [4.6, 0.02]] as const) {
    const ring = new Mesh(new TorusGeometry(radius, tube, 8, 120), neon); ring.rotation.x = Math.PI / 2; ring.position.y = 0.01; world.add(ring);
  }
  /* Podium: blocks rise as the page opens. */
  const blocks = HEIGHTS.map((height, i) => {
    const block = new Group(), body = new Mesh(new BoxGeometry(2.3, 1, 2.1).translate(0, 0.5, 0), dark);
    const metal = new MeshStandardMaterial({ color: METALS[i], metalness: 1, roughness: 0.25 });
    const cap = new Mesh(new BoxGeometry(2.44, 0.14, 2.24), metal);
    const number = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ transparent: true, map: canvasTexture(256, 256, (c) => {
      c.fillStyle = METALS[i]!; c.font = "900 220px system-ui"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(String(i + 1), 128, 142);
    }) }));
    number.position.z = 1.07;
    block.add(body, cap, number);
    block.position.x = XS[i]!;
    world.add(block);
    return { body, cap, number, height, now: options.still ? height : 0.05 };
  });
  /* Crown for the leader */
  const crown = new Group(), gold = new MeshStandardMaterial({ color: "#ffc83d", metalness: 1, roughness: 0.2, emissive: "#5a3a00", emissiveIntensity: 0.6 });
  crown.add(new Mesh(new CylinderGeometry(0.46, 0.4, 0.2, 24), gold));
  for (let i = 0; i < 6; i++) {
    const spike = new Mesh(new ConeGeometry(0.12, 0.36, 8), gold), a = (i / 6) * Math.PI * 2;
    spike.position.set(Math.cos(a) * 0.4, 0.24, Math.sin(a) * 0.4); crown.add(spike);
  }
  /* The pot: the coins still on stage are the share of the money still to be won. */
  const coins = new InstancedMesh(new CylinderGeometry(0.3, 0.3, 0.09, 20), gold, COINS), at = new Matrix4(), dummy = new Object3D();
  for (let i = 0; i < COINS; i++) {
    const stack = i % 10, level = Math.floor(i / 10), side = stack < 5 ? -1 : 1, n = stack % 5;
    dummy.position.set(side * (4.55 + (n % 2) * 0.68 + (n === 4 ? 0.34 : 0)), 0.05 + level * 0.095, -1.3 + Math.floor(n / 2) * 0.72);
    dummy.rotation.y = i; dummy.updateMatrix(); coins.setMatrixAt(i, at.copy(dummy.matrix));
  }
  world.add(coins);
  /* Embers */
  const EMBERS = innerWidth < 700 ? 110 : 240, spots = new Float32Array(EMBERS * 3), speeds = new Float32Array(EMBERS);
  for (let i = 0; i < EMBERS; i++) { spots.set([MathUtils.randFloatSpread(17), Math.random() * 8, MathUtils.randFloatSpread(11) - 1], i * 3); speeds[i] = 0.25 + Math.random() * 0.8; }
  const dust = new BufferGeometry().setAttribute("position", new BufferAttribute(spots, 3));
  const glow = canvasTexture(64, 64, (c) => { const g = c.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, "#fff"); g.addColorStop(0.35, "#ffb45a"); g.addColorStop(1, "#0000"); c.fillStyle = g; c.fillRect(0, 0, 64, 64); });
  scene.add(new Points(dust, new PointsMaterial({ map: glow, size: 0.16, transparent: true, depthWrite: false, blending: AdditiveBlending, color: "#ff9a3c" })));

  /* Players */
  const players = new Map<string, Player>(), loader = new TextureLoader().setCrossOrigin("anonymous");
  const round = new CircleGeometry(0.74, 48), rimShape = new CylinderGeometry(0.86, 0.86, 0.16, 48).rotateX(Math.PI / 2), hoop = new TorusGeometry(0.8, 0.07, 12, 56);
  function add(id: string): Player {
    const group = new Group(), medal = new Group(), rim = new MeshStandardMaterial({ metalness: 1, roughness: 0.24, emissiveIntensity: 0.28 });
    const front = new MeshBasicMaterial({ toneMapped: false }), face = new Mesh(round, front), back = new Mesh(round, front);
    face.position.z = 0.085; back.position.z = -0.085; back.rotation.y = Math.PI;
    const tag = new Sprite(new SpriteMaterial({ transparent: true, depthTest: false })); tag.scale.set(2.15, 0.67, 1); tag.renderOrder = 2;
    medal.add(new Mesh(rimShape, rim), new Mesh(hoop, rim), face, back);
    medal.userData.id = id;
    group.add(medal, tag);
    group.position.set(0, 7, -4);
    world.add(group);
    return { id, group, medal, face: front, rim, tag, rank: -1, look: "", photo: null, bob: Math.random() * 6 };
  }
  function drop(p: Player) {
    world.remove(p.group);
    p.face.map?.dispose(); p.face.dispose(); p.rim.dispose(); p.tag.material.map?.dispose(); p.tag.material.dispose();
  }
  const swap = (m: { map: Texture | null; needsUpdate: boolean }, t: Texture) => { m.map?.dispose(); m.map = t; m.needsUpdate = true; };
  let wide = true;
  /** Where a rank stands: on the podium, or along the front edge of the stage. */
  function place(rank: number): [number, number, number, number] {
    if (rank < 3) return [XS[rank]!, blocks[rank]!.now + 1.15 + (rank === 0 ? 0.12 : 0), 0.1, rank === 0 ? 1.14 : 0.95];
    const seat = rank - 3 - (RUNNERS - 1) / 2;
    return [seat * 1.72, 0.6, 4.6 - Math.abs(seat) * 0.62, 0.5];
  }

  function update(leaders: Leader[], me: string | null, left: number) {
    const shown = leaders.slice(0, 3 + RUNNERS), ids = new Set(shown.map((l) => l.id));
    for (const [id, p] of players) if (!ids.has(id) && !id.startsWith("open-")) { drop(p); players.delete(id); }
    const rows = shown.map((l, rank) => ({ id: l.id, rank, title: l.nick, sub: `${l.count} referral${l.count === 1 ? "" : "s"}`, photo: l.photo, letters: initials(l.nick) }));
    // Empty podium places invite people to take them.
    for (let rank = 0; rank < 3; rank++) {
      const id = `open-${rank}`;
      if (rank < shown.length) { const p = players.get(id); if (p) { drop(p); players.delete(id); } }
      else rows.push({ id, rank, title: "Up for grabs", sub: `Place ${rank + 1}`, photo: null, letters: "?" });
    }
    for (const r of rows) {
      let p = players.get(r.id);
      if (!p) players.set(r.id, (p = add(r.id)));
      const q = p;
      q.rank = r.rank;
      q.rim.color = new Color(METALS[r.rank] ?? (r.id === me ? "#a4f54b" : "#5d7a5a"));
      q.rim.emissive = q.rim.color;
      q.group.visible = r.rank < 3 || wide;
      const look = [r.title, r.sub, r.id === me, r.rank < 3].join("|");
      if (look !== q.look) {
        q.look = look;
        swap(q.tag.material, label(r.title, r.sub, r.id === me));
        if (!q.photo) swap(q.face, face(r.letters, r.id.startsWith("open-") ? "#2c382e" : "#3e7d34"));
      }
      if (r.photo !== q.photo) {
        q.photo = r.photo;
        if (r.photo) loader.load(photoUrl(r.photo), (t) => { if (q.photo !== r.photo || players.get(q.id) !== q) return t.dispose(); t.colorSpace = SRGBColorSpace; swap(q.face, t); if (options.still) draw(0); }, undefined, () => { q.photo = null; });
        else swap(q.face, face(r.letters, "#3e7d34"));
      }
    }
    coins.count = Math.round(MathUtils.clamp(left, 0, 1) * COINS);
    if (options.still) draw(0);
  }

  /* Movement */
  let time = 0, yaw = 0, spin = 0, lean = 0, dragging: number | null = null, moved = 0;
  function draw(dt: number) {
    time += dt;
    const ease = options.still ? 1 : 1 - Math.exp(-dt * 3.2);
    blocks.forEach((b, i) => {
      if (time > (2 - i) * 0.35 || options.still) b.now += (b.height - b.now) * ease;
      b.body.scale.y = b.now; b.cap.position.y = b.now; b.number.position.y = Math.max(0.55, b.now - 1.05);
    });
    for (const p of players.values()) {
      const [x, y, z, size] = place(p.rank), bob = options.still ? 0 : Math.sin(time * 1.5 + p.bob) * 0.07;
      p.group.position.x += (x - p.group.position.x) * ease;
      p.group.position.y += (y - p.group.position.y) * ease;
      p.group.position.z += (z - p.group.position.z) * ease;
      p.medal.position.y = bob;
      p.medal.scale.setScalar(size);
      p.medal.rotation.y = options.still ? 0 : Math.sin(time * 0.8 + p.bob) * 0.42;
      p.tag.position.set(0, p.rank < 3 ? -size - 0.02 : size + 0.28, 0.95 * size);
      p.tag.scale.set(p.rank < 3 ? 2.15 : 1.45, p.rank < 3 ? 0.67 : 0.45, 1);
      if (p.rank === 0) { p.medal.add(crown); crown.position.set(0, 1.02, 0); crown.rotation.y = time * 0.7; crown.visible = !p.id.startsWith("open-"); }
    }
    if (!options.still) {
      for (let i = 0; i < EMBERS; i++) { const y = i * 3 + 1; spots[y]! += speeds[i]! * dt; spots[i * 3]! += Math.sin(time + i) * dt * 0.12; if (spots[y]! > 8.5) spots[y] = -0.3; }
      dust.attributes.position!.needsUpdate = true;
      fire.intensity = 45 + Math.sin(time * 9) * 7 + Math.sin(time * 23) * 4;
      if (dragging === null) yaw += (0 - yaw) * ease * 0.25;
    }
    spin += (yaw + lean - spin) * (options.still ? 1 : Math.min(1, dt * 7));
    world.rotation.y = spin + (options.still ? 0 : Math.sin(time * 0.35) * 0.09);
    renderer.render(scene, camera);
  }

  const size = () => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    wide = w / h > 1.15;
    camera.aspect = w / h;
    camera.position.set(0, wide ? 4.6 : 4.2, wide ? 15.6 : MathUtils.clamp(14 / camera.aspect, 13, 21));
    camera.lookAt(0, wide ? 1.6 : 2.2, 0);
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    for (const p of players.values()) p.group.visible = p.rank < 3 || wide;
    draw(0);
  };
  const resizes = new ResizeObserver(size); resizes.observe(host);

  const ray = new Raycaster(), point = new Vector2();
  const onDown = (e: PointerEvent) => { dragging = e.clientX; moved = 0; };
  const onMove = (e: PointerEvent) => {
    const box = host.getBoundingClientRect();
    if (dragging !== null) { const dx = e.clientX - dragging; dragging = e.clientX; moved += Math.abs(dx); yaw = MathUtils.clamp(yaw + dx * 0.006, -0.9, 0.9); if (options.still) draw(0); }
    else if (e.pointerType === "mouse" && !options.still) lean = ((e.clientX - box.left) / box.width - 0.5) * 0.3;
  };
  const onUp = (e: PointerEvent) => {
    const clicked = dragging !== null && moved < 6 && e.type === "pointerup";
    dragging = null;
    if (!clicked) return;
    const box = host.getBoundingClientRect();
    ray.setFromCamera(point.set(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1), camera);
    const hit = ray.intersectObjects([...players.values()].filter((p) => p.group.visible).map((p) => p.medal), true)[0];
    for (let o: Object3D | null = hit?.object ?? null; o; o = o.parent) if (o.userData.id) { options.onPick(o.userData.id as string); break; }
  };
  const el = renderer.domElement;
  el.addEventListener("pointerdown", onDown); window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); window.addEventListener("pointercancel", onUp);

  /* Only runs while it can be seen, to spare batteries. */
  let frame = 0, last = 0, visible = false;
  const loop = (now: number) => { frame = requestAnimationFrame(loop); draw(Math.min(0.05, (now - last) / 1000)); last = now; };
  const play = () => { cancelAnimationFrame(frame); if (visible && !document.hidden && !options.still) { last = performance.now(); frame = requestAnimationFrame(loop); } };
  const sight = new IntersectionObserver(([x]) => { visible = x!.isIntersecting; play(); }); sight.observe(host);
  document.addEventListener("visibilitychange", play);

  return {
    update,
    dispose() {
      cancelAnimationFrame(frame); sight.disconnect(); resizes.disconnect();
      document.removeEventListener("visibilitychange", play); window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onUp);
      for (const p of players.values()) drop(p);
      scene.traverse((o) => { const m = o as Mesh; m.geometry?.dispose?.(); for (const x of [m.material].flat() as (Material & { map?: Texture })[]) { x?.map?.dispose(); x?.dispose(); } });
      env.dispose(); pmrem.dispose(); renderer.dispose(); el.remove();
    },
  };
}
