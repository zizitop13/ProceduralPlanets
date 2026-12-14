import { Vector3 } from 'three';

const flightKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'ShiftLeft', 'ShiftRight']);

export class SpaceFlightControls {
  constructor(camera, canvas, orbit, onChange) {
    this.camera = camera;
    this.canvas = canvas;
    this.orbit = orbit;
    this.onChange = onChange;
    this.keys = new Set();
    this.direction = new Vector3();
    this.active = false;
    this.speed = 1;
    this.drag = null;
    this.events = new AbortController();
    const { signal } = this.events;
    canvas.addEventListener('keydown', event => {
      if (!this.active || !flightKeys.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      this.keys.add(event.code);
    }, { signal });
    canvas.addEventListener('keyup', event => this.keys.delete(event.code), { signal });
    canvas.addEventListener('blur', () => this.keys.clear(), { signal });
    canvas.addEventListener('pointerdown', event => {
      if (!this.active || event.button !== 0 || this.drag) return;
      this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
      canvas.focus();
    }, { signal });
    canvas.addEventListener('pointermove', event => {
      if (!this.drag || this.drag.id !== event.pointerId) return;
      camera.rotateY((this.drag.x - event.clientX) * 0.003);
      camera.rotateX((this.drag.y - event.clientY) * 0.003);
      this.drag.x = event.clientX;
      this.drag.y = event.clientY;
    }, { signal });
    canvas.addEventListener('lostpointercapture', () => { this.drag = null; }, { signal });
    canvas.addEventListener('wheel', event => {
      if (!this.active) return;
      event.preventDefault();
      const factor = event.deltaY > 0 ? 1.5 : 1 / 1.5;
      this.speed = Math.min(20, Math.max(0.005, this.speed * factor));
    }, { passive: false, signal });
  }

  enter() {
    this.saved = { position: this.camera.position.clone(), rotation: this.camera.quaternion.clone() };
    this.active = true;
    this.speed = 1;
    this.orbit.enabled = false;
    this.previousTabIndex = this.canvas.getAttribute('tabindex');
    this.canvas.tabIndex = 0;
    this.canvas.focus();
    this.onChange?.(true);
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.keys.clear();
    if (this.drag && this.canvas.hasPointerCapture(this.drag.id)) this.canvas.releasePointerCapture(this.drag.id);
    this.drag = null;
    this.camera.position.copy(this.saved.position);
    this.camera.quaternion.copy(this.saved.rotation);
    this.orbit.enabled = true;
    if (this.previousTabIndex === null) this.canvas.removeAttribute('tabindex');
    else this.canvas.setAttribute('tabindex', this.previousTabIndex);
    this.saved = null;
    this.onChange?.(false);
  }

  step(delta, planet) {
    if (!this.active || !this.keys.size || !delta) return;
    const axis = (plus, minus) => Number(this.keys.has(plus)) - Number(this.keys.has(minus));
    this.direction.set(axis('KeyD', 'KeyA'),
      Number(this.keys.has('Space')) - Number(this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')),
      axis('KeyS', 'KeyW'));
    if (this.direction.lengthSq() > 0) {
      const ringDistance = planet.ringDistanceTo(this.camera.position);
      const { radius } = planet.params;
      const clearance = planet.ringDetail ? 2 * radius / planet.ringDetail.radiusMeters : radius * 1e-6;
      const rate = Math.min(radius * 0.35, Math.max(clearance, ringDistance * 0.7)) * this.speed;
      this.camera.position.add(this.direction.normalize().applyQuaternion(this.camera.quaternion).multiplyScalar(rate * delta));
      const minimum = radius + clearance;
      if (this.camera.position.lengthSq() < minimum ** 2) this.camera.position.setLength(minimum);
    }
    this.camera.rotateZ(axis('KeyQ', 'KeyE') * 1.8 * delta);
  }

  dispose() {
    this.exit();
    this.events.abort();
  }
}
