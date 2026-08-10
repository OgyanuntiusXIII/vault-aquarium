import type { FishAppearance, VaultAquariumSettings } from "./types";
import { clamp, copyAppearance, lerpAppearance } from "./utils";

export interface FishAssetUrls {
  bodyBase: string;
  bodyLine: string;
  finsBase: string;
  finsLine: string;
  patternBase: string;
  pectoralBase: string;
  pectoralLine: string;
}

type AppearanceListener = (appearance: FishAppearance) => void;

interface DartMotion {
  startedAt: number;
  duration: number;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
}

interface DragState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  lastClientX: number;
  startX: number;
  startY: number;
  moved: boolean;
}

const APPEARANCE_TIME_CONSTANT_MS = 6 * 60 * 60 * 1000;
/**
 * 外観をCSSへ書き戻す間隔。
 * 時定数6時間の色変化を毎フレーム書き戻す意味はないので、1秒に1回へ間引く。
 */
const APPEARANCE_APPLY_INTERVAL_MS = 1000;
/**
 * prefers-reduced-motion のときの更新間隔。
 * 泳がない・跳ねないので requestAnimationFrame は使わず、1秒間隔のタイマーで足りる。
 */
const REDUCED_MOTION_TICK_MS = 1000;
const APPEARANCE_NOTIFY_INTERVAL_MS = 5000;
const DRAG_THRESHOLD_PX = 5;
/** dartTo() の既定の所要時間 */
const DART_DURATION_MS = 720;
// 素材PNGは実魚領域(1753x1316)へクロップ済みなので、キャンバスは表示枠と一致する。
// 旧素材(3489x2617・余白込み)時代はここでオフセットしてクロップしていた。
const CANVAS_TO_CROP_WIDTH = 1;
const CANVAS_TO_CROP_HEIGHT = 1316 / 1753;
const CROP_LEFT = 0;
const CROP_TOP = 0;

export class FishRenderer {
  private readonly overlayEl: HTMLDivElement;
  private readonly fishButtonEl: HTMLButtonElement;
  private readonly visualEl: HTMLDivElement;
  private readonly canvasEl: HTMLDivElement;
  private readonly actionMenuEl: HTMLDivElement;
  private readonly patternEls: HTMLDivElement[] = [];
  private animationFrame = 0;
  private reducedMotionTimer = 0;
  /** ループが回っているか。魚を隠している間は false。 */
  private running = false;
  /** 現在のドライバが requestAnimationFrame か（false なら間引きタイマー）。 */
  private usingFrames = false;
  /** ループを止めた時刻。再開時に、止まっていた分の外観変化を一度に進める。 */
  private pausedAt = 0;
  private previousFrameAt = performance.now();
  private lastAppearanceNotificationAt = 0;
  private lastAppearanceAppliedAt = 0;
  // 毎フレームの getBoundingClientRect を避けるため、寸法はキャッシュして
  // 設定変更・オーバーレイのリサイズ・メニュー開閉のときだけ測り直す。
  private viewportWidth = window.innerWidth;
  private viewportHeight = window.innerHeight;
  private visualWidth = 0;
  private visualHeight = 0;
  private menuWidth = 0;
  private menuHeight = 0;
  private resizeObserver: ResizeObserver | null = null;
  private readonly reducedMotionQuery = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  );
  private x = Math.max(24, window.innerWidth * 0.18);
  private baseY = Math.max(90, window.innerHeight * 0.62);
  private direction: 1 | -1 = 1;
  private visible = true;
  private actionOpen = false;
  private dartMotion: DartMotion | null = null;
  private dragState: DragState | null = null;
  private settings: VaultAquariumSettings;
  private currentAppearance: FishAppearance;
  private targetAppearance: FishAppearance;

  constructor(
    assets: FishAssetUrls,
    settings: VaultAquariumSettings,
    currentAppearance: FishAppearance,
    targetAppearance: FishAppearance,
    private readonly onDartStart: () => void,
    private readonly onStatus: (anchor: HTMLElement) => void,
    private readonly onHide: () => void,
    private readonly onAppearanceChanged: AppearanceListener,
  ) {
    this.settings = settings;
    this.currentAppearance = copyAppearance(currentAppearance);
    this.targetAppearance = copyAppearance(targetAppearance);

    this.overlayEl = document.body.createDiv({ cls: "vault-aquarium-overlay" });
    this.fishButtonEl = this.overlayEl.createEl("button", {
      cls: "vault-aquarium-fish-button",
      attr: {
        type: "button",
        "aria-label": `${settings.fishName}の情報を表示`,
      },
    });
    this.visualEl = this.fishButtonEl.createDiv({
      cls: "vault-aquarium-fish-visual",
    });
    this.canvasEl = this.visualEl.createDiv({
      cls: "vault-aquarium-canvas",
    });
    this.actionMenuEl = this.overlayEl.createDiv({
      cls: "vault-aquarium-action-menu",
      attr: { "aria-hidden": "true" },
    });
    const statusButton = this.actionMenuEl.createEl("button", {
      cls: "vault-aquarium-action-button is-primary",
      text: "ベタのステータス",
      attr: { type: "button" },
    });
    const hideButton = this.actionMenuEl.createEl("button", {
      cls: "vault-aquarium-action-button",
      text: "隠す",
      attr: { type: "button" },
    });

    this.buildLayers(assets);
    this.fishButtonEl.addEventListener("pointerdown", this.handlePointerDown);
    this.fishButtonEl.addEventListener("pointermove", this.handlePointerMove);
    this.fishButtonEl.addEventListener("pointerup", this.handlePointerUp);
    this.fishButtonEl.addEventListener("pointercancel", this.handlePointerCancel);
    this.fishButtonEl.addEventListener("click", this.handleClick);
    statusButton.addEventListener("click", (event) => {
      event.stopPropagation();
      this.setActionOpen(false);
      this.onStatus(this.fishButtonEl);
    });
    hideButton.addEventListener("click", (event) => {
      event.stopPropagation();
      this.setActionOpen(false);
      this.onHide();
    });
    document.addEventListener("pointerdown", this.handleOutsidePointer);
    this.reducedMotionQuery.addEventListener(
      "change",
      this.handleReducedMotionChange,
    );
    this.resizeObserver = new ResizeObserver(this.handleOverlayResize);
    this.resizeObserver.observe(this.overlayEl);
    this.applySettings(settings);
    this.applyAppearance(this.currentAppearance);
    this.syncLoop();
  }

  destroy(): void {
    this.clearDriver();
    this.running = false;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.reducedMotionQuery.removeEventListener(
      "change",
      this.handleReducedMotionChange,
    );
    this.fishButtonEl.removeEventListener("pointerdown", this.handlePointerDown);
    this.fishButtonEl.removeEventListener("pointermove", this.handlePointerMove);
    this.fishButtonEl.removeEventListener("pointerup", this.handlePointerUp);
    this.fishButtonEl.removeEventListener("pointercancel", this.handlePointerCancel);
    this.fishButtonEl.removeEventListener("click", this.handleClick);
    document.removeEventListener("pointerdown", this.handleOutsidePointer);
    this.overlayEl.remove();
  }

  applySettings(settings: VaultAquariumSettings): void {
    this.settings = settings;
    this.measureViewport();
    const { width: viewportWidth } = this.getViewportSize();
    const size = Math.min(settings.fishSize, viewportWidth * 0.72);
    // 毎フレームの実測をやめたので、ここで決めた寸法をそのままキャッシュする。
    this.visualWidth = size;
    this.visualHeight = size * (1316 / 1753);
    this.visualEl.style.width = `${size}px`;
    this.visualEl.style.height = `${size * (1316 / 1753)}px`;
    this.canvasEl.style.width = `${size * CANVAS_TO_CROP_WIDTH}px`;
    this.canvasEl.style.height = `${size * CANVAS_TO_CROP_HEIGHT}px`;
    this.canvasEl.style.left = `${-size * CROP_LEFT}px`;
    this.canvasEl.style.top = `${-size * CROP_TOP}px`;
    // 線画は常に黒・不透明。透明度設定は着色レイヤーだけへ適用する。
    this.fishButtonEl.setCssStyles({ opacity: "1" });
    this.canvasEl.style.setProperty("--fish-fill-opacity", `${settings.opacity}`);
    this.fishButtonEl.setAttribute(
      "aria-label",
      `${settings.fishName}の情報を表示`,
    );
    this.updateDisplay();
  }

  setContextVisible(visible: boolean): void {
    this.visible = visible;
    this.updateDisplay();
  }

  setTargetAppearance(appearance: FishAppearance): void {
    this.targetAppearance = copyAppearance(appearance);
  }

  setCurrentAppearance(appearance: FishAppearance): void {
    this.currentAppearance = copyAppearance(appearance);
    this.lastAppearanceAppliedAt = performance.now();
    this.applyAppearance(this.currentAppearance);
  }

  getCurrentAppearance(): FishAppearance {
    return copyAppearance(this.currentAppearance);
  }

  /** ループが回っているか。保存側が「時間が進んだか」を判断するために使う。 */
  isRunning(): boolean {
    return this.running;
  }

  private updateDisplay(): void {
    if (!this.settings.showFish || !this.visible) this.setActionOpen(false);
    this.overlayEl.toggleClass(
      "is-hidden",
      !this.settings.showFish || !this.visible,
    );
    this.syncLoop();
  }

  /** 魚が画面に出ているか。隠している間はループを回す必要がない。 */
  private isActive(): boolean {
    return this.settings.showFish && this.visible;
  }

  /**
   * requestAnimationFrame が要るか。
   * 通常時は要る。reduced-motion では泳がないので、ドラッグ中とダート中だけ要る。
   */
  private wantsAnimationFrame(): boolean {
    if (!this.reducedMotionQuery.matches) return true;
    return this.dragState?.moved === true || this.dartMotion !== null;
  }

  /** 表示状態と動きの要否から、ループの起動・停止・ドライバ切り替えを行う。 */
  private syncLoop(): void {
    if (this.isActive()) this.startLoop();
    else this.stopLoop();
  }

  private startLoop(): void {
    const useFrames = this.wantsAnimationFrame();
    if (this.running && this.usingFrames === useFrames) return;
    const wasRunning = this.running;
    this.clearDriver();
    if (!wasRunning) {
      this.measureViewport();
      this.advanceForPausedTime();
    }
    this.running = true;
    this.usingFrames = useFrames;
    this.previousFrameAt = performance.now();
    if (useFrames) {
      this.animationFrame = requestAnimationFrame(this.tick);
    } else {
      this.reducedMotionTimer = window.setInterval(
        this.intervalTick,
        REDUCED_MOTION_TICK_MS,
      );
    }
  }

  private stopLoop(): void {
    if (!this.running) return;
    this.clearDriver();
    this.running = false;
    this.pausedAt = Date.now();
    // 停止時点の姿を一度だけ通知し、保存側が取りこぼさないようにする。
    this.onAppearanceChanged(copyAppearance(this.currentAppearance));
  }

  private clearDriver(): void {
    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame);
      this.animationFrame = 0;
    }
    if (this.reducedMotionTimer) {
      window.clearInterval(this.reducedMotionTimer);
      this.reducedMotionTimer = 0;
    }
  }

  /** 隠している間も時間は流れているので、再表示時に止まっていた分を一度に進める。 */
  private advanceForPausedTime(): void {
    if (!this.pausedAt) return;
    const elapsed = Math.max(0, Date.now() - this.pausedAt);
    this.pausedAt = 0;
    if (elapsed < 1000) return;
    const blend = 1 - Math.exp(-elapsed / APPEARANCE_TIME_CONSTANT_MS);
    this.currentAppearance = lerpAppearance(
      this.currentAppearance,
      this.targetAppearance,
      blend,
    );
    this.applyAppearance(this.currentAppearance);
    this.onAppearanceChanged(copyAppearance(this.currentAppearance));
  }

  private readonly handleReducedMotionChange = (): void => {
    this.syncLoop();
  };

  private readonly handleOverlayResize = (): void => {
    // ウィンドウやペインの大きさが変わったときだけ測り直す。
    this.applySettings(this.settings);
  };

  private measureViewport(): void {
    this.viewportWidth = this.overlayEl.clientWidth || window.innerWidth;
    this.viewportHeight = this.overlayEl.clientHeight || window.innerHeight;
  }

  private readonly handleOutsidePointer = (event: PointerEvent): void => {
    if (
      this.actionOpen &&
      event.target instanceof Node &&
      !this.actionMenuEl.contains(event.target) &&
      !this.fishButtonEl.contains(event.target)
    ) {
      this.setActionOpen(false);
    }
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (!event.isPrimary || event.button !== 0) return;
    this.dartMotion = null;
    this.fishButtonEl.removeClass("is-darting");
    this.dragState = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      lastClientX: event.clientX,
      startX: this.x,
      startY: this.baseY,
      moved: false,
    };
    this.fishButtonEl.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const drag = this.dragState;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startClientX;
    const deltaY = event.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) >= DRAG_THRESHOLD_PX) {
      drag.moved = true;
      this.setActionOpen(false);
      this.onDartStart();
      this.fishButtonEl.addClass("is-dragging");
      // reduced-motion で間引きタイマーに落ちていても、ドラッグ中だけは毎フレーム追従させる。
      this.syncLoop();
    }
    if (!drag.moved) return;

    const width = this.visualWidth;
    const height = this.visualHeight;
    const { width: viewportWidth, height: viewportHeight } =
      this.getViewportSize();
    this.x = clamp(drag.startX + deltaX, 16, viewportWidth - width - 16);
    this.baseY = clamp(
      drag.startY + deltaY,
      72,
      viewportHeight - height - 24,
    );
    const horizontalStep = event.clientX - drag.lastClientX;
    if (Math.abs(horizontalStep) >= 0.5) {
      this.direction = horizontalStep > 0 ? 1 : -1;
    }
    drag.lastClientX = event.clientX;
    event.preventDefault();
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const drag = this.dragState;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (this.fishButtonEl.hasPointerCapture(event.pointerId)) {
      this.fishButtonEl.releasePointerCapture(event.pointerId);
    }
    this.dragState = null;
    this.fishButtonEl.removeClass("is-dragging");
    // ドラッグしていなければクリック。その場でメニューを開閉する。
    if (!drag.moved) this.setActionOpen(!this.actionOpen);
    this.syncLoop();
    event.preventDefault();
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    if (this.dragState?.pointerId !== event.pointerId) return;
    this.dragState = null;
    this.fishButtonEl.removeClass("is-dragging");
    this.syncLoop();
  };

  private readonly handleClick = (event: MouseEvent): void => {
    event.stopPropagation();
    // ポインター操作はpointerupで処理済み。detail=0のキーボード操作だけ補完する。
    if (event.detail === 0) this.setActionOpen(!this.actionOpen);
  };

  private setActionOpen(open: boolean): void {
    this.actionOpen = open;
    this.actionMenuEl.toggleClass("is-open", open);
    this.actionMenuEl.setAttribute("aria-hidden", open ? "false" : "true");
    this.fishButtonEl.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      // メニューの寸法は開いた瞬間に一度だけ測る。中身は固定なので毎フレーム測る必要がない。
      const rect = this.actionMenuEl.getBoundingClientRect();
      this.menuWidth = rect.width;
      this.menuHeight = rect.height;
    }
  }

  /**
   * 指定した座標へ素早く泳ぐ。座標は表示可能な範囲へ丸める。
   *
   * クリック操作からは呼ばない（クリックはその場でメニューを開く）。
   * 「餌の位置へ泳がせる」など、外側から魚を動かすための公開APIとして残している。
   */
  public dartTo(
    targetX: number,
    targetY: number,
    durationMs: number = DART_DURATION_MS,
  ): void {
    if (this.dartMotion) return;
    this.setActionOpen(false);
    this.onDartStart();
    const size = this.visualWidth;
    const height = this.visualHeight;
    const { width: viewportWidth, height: viewportHeight } =
      this.getViewportSize();
    const clampedX = clamp(targetX, 16, Math.max(16, viewportWidth - size - 16));
    const clampedY = clamp(
      targetY,
      72,
      Math.max(72, viewportHeight - height - 24),
    );
    this.direction = clampedX > this.x ? 1 : -1;
    if (this.reducedMotionQuery.matches) {
      // 動きを減らす設定では泳いで見せず、その位置へ即座に移す。
      this.x = clampedX;
      this.baseY = clampedY;
      this.moveFish(performance.now(), 0);
      return;
    }
    this.dartMotion = {
      startedAt: performance.now(),
      duration: Math.max(1, durationMs),
      startX: this.x,
      startY: this.baseY,
      targetX: clampedX,
      targetY: clampedY,
    };
    this.fishButtonEl.addClass("is-darting");
    this.syncLoop();
  }

  private buildLayers(assets: FishAssetUrls): void {
    const finsMotion = this.canvasEl.createDiv({
      cls: "vault-aquarium-layer-group vault-aquarium-fins-motion",
    });
    this.addMaskLayer(finsMotion, assets.finsBase, [
      "vault-aquarium-layer",
      "vault-aquarium-fins-base",
    ]);
    this.patternEls.push(
      this.addMaskLayer(finsMotion, assets.patternBase, [
        "vault-aquarium-layer",
        "vault-aquarium-pattern",
      ]),
    );
    this.addMaskLayer(this.canvasEl, assets.bodyBase, [
      "vault-aquarium-layer",
      "vault-aquarium-body-base",
    ]);

    const pectoralMotion = this.canvasEl.createDiv({
      cls: "vault-aquarium-layer-group vault-aquarium-pectoral-motion",
    });
    this.addMaskLayer(pectoralMotion, assets.pectoralBase, [
      "vault-aquarium-layer",
      "vault-aquarium-pectoral-base",
    ]);
    this.patternEls.push(
      this.addMaskLayer(pectoralMotion, assets.pectoralLine, [
        "vault-aquarium-layer",
        "vault-aquarium-pattern",
        "vault-aquarium-pectoral-pattern",
      ]),
    );
    // 線画レイヤーはすべての塗り・模様より後に追加して最前面へ置く。
    const finsLineMotion = this.canvasEl.createDiv({
      cls: "vault-aquarium-layer-group vault-aquarium-fins-line-motion",
    });
    this.addMaskLayer(finsLineMotion, assets.finsLine, [
      "vault-aquarium-layer",
      "vault-aquarium-line",
    ]);
    this.addMaskLayer(this.canvasEl, assets.bodyLine, [
      "vault-aquarium-layer",
      "vault-aquarium-line",
    ]);
  }

  private addMaskLayer(
    parent: HTMLElement,
    url: string,
    classes: string[],
  ): HTMLDivElement {
    const element = parent.createDiv({ cls: classes.join(" ") });
    const image = `url(\"${url}\")`;
    element.style.maskImage = image;
    element.style.setProperty("-webkit-mask-image", image);
    return element;
  }

  private readonly tick = (now: number): void => {
    this.animationFrame = 0;
    this.step(now);
    // step の中でドライバが切り替わっていない場合だけ次のフレームを予約する。
    if (this.running && this.usingFrames && this.animationFrame === 0) {
      this.animationFrame = requestAnimationFrame(this.tick);
    }
  };

  private readonly intervalTick = (): void => {
    this.step(performance.now());
  };

  private step(now: number): void {
    const deltaMs = Math.min(
      REDUCED_MOTION_TICK_MS * 2,
      Math.max(0, now - this.previousFrameAt),
    );
    this.previousFrameAt = now;
    // 泳ぎは従来どおり100msで頭打ちにする。バックグラウンド復帰で一気に飛ばさないため。
    this.moveFish(now, Math.min(100, deltaMs));

    const blend = 1 - Math.exp(-deltaMs / APPEARANCE_TIME_CONSTANT_MS);
    this.currentAppearance = lerpAppearance(
      this.currentAppearance,
      this.targetAppearance,
      blend,
    );
    // 6時間かけて変わる色を毎フレーム書き戻す必要はない。
    if (now - this.lastAppearanceAppliedAt >= APPEARANCE_APPLY_INTERVAL_MS) {
      this.lastAppearanceAppliedAt = now;
      this.applyAppearance(this.currentAppearance);
    }

    if (now - this.lastAppearanceNotificationAt >= APPEARANCE_NOTIFY_INTERVAL_MS) {
      this.lastAppearanceNotificationAt = now;
      this.onAppearanceChanged(copyAppearance(this.currentAppearance));
    }
  }

  private moveFish(now: number, deltaMs: number): void {
    // 寸法はキャッシュ済み。ここでレイアウトを読むと毎フレーム再計算が走る。
    const size = this.visualWidth;
    const height = this.visualHeight;
    const { width: viewportWidth, height: viewportHeight } =
      this.getViewportSize();
    const minimumX = 16;
    const maximumX = Math.max(minimumX, viewportWidth - size - 16);
    const maxY = Math.max(72, viewportHeight - height - 24);
    // 動きを減らす設定では、泳ぎも上下運動も行わない（CSSのヒレ停止と揃える）。
    const motionAllowed = !this.reducedMotionQuery.matches;
    if (this.dartMotion) {
      const progress = clamp(
        (now - this.dartMotion.startedAt) / this.dartMotion.duration,
      );
      const eased = 1 - Math.pow(1 - progress, 3);
      this.x =
        this.dartMotion.startX +
        (this.dartMotion.targetX - this.dartMotion.startX) * eased;
      this.baseY =
        this.dartMotion.startY +
        (this.dartMotion.targetY - this.dartMotion.startY) * eased;
      if (progress >= 1) {
        this.x = this.dartMotion.targetX;
        this.baseY = this.dartMotion.targetY;
        this.dartMotion = null;
        this.fishButtonEl.removeClass("is-darting");
        // ダートが終わったら、必要に応じて間引きタイマーへ戻す。
        this.syncLoop();
      }
    } else if (motionAllowed && !this.dragState?.moved) {
      this.x += this.direction * this.settings.swimSpeed * (deltaMs / 1000);
      if (this.x >= maximumX) {
        this.x = maximumX;
        this.direction = -1;
      } else if (this.x <= minimumX) {
        this.x = minimumX;
        this.direction = 1;
      }
      this.baseY = clamp(this.baseY, 72, maxY);
    } else {
      this.x = clamp(this.x, minimumX, maximumX);
      this.baseY = clamp(this.baseY, 72, maxY);
    }
    const bob = motionAllowed ? Math.sin(now / 2200) * 7 : 0;
    const renderedY = this.baseY + bob;
    this.fishButtonEl.style.transform = `translate3d(${this.x}px, ${renderedY}px, 0)`;
    // 元絵は左向き。進行方向に合わせて反転する。
    this.visualEl.style.transform = `scaleX(${this.direction === -1 ? 1 : -1})`;
    if (this.actionOpen) {
      const menuWidth = this.menuWidth;
      const menuHeight = this.menuHeight;
      const menuX = clamp(
        this.x + size / 2 - menuWidth / 2,
        8,
        viewportWidth - menuWidth - 8,
      );
      const belowY = renderedY + height + 8;
      const menuY =
        belowY + menuHeight <= viewportHeight - 8
          ? belowY
          : Math.max(8, renderedY - menuHeight - 8);
      this.actionMenuEl.style.transform = `translate3d(${menuX}px, ${menuY}px, 0)`;
    }
  }

  private getViewportSize(): { width: number; height: number } {
    // 実測は measureViewport() のときだけ。ここではキャッシュを返す。
    return { width: this.viewportWidth, height: this.viewportHeight };
  }

  private applyAppearance(appearance: FishAppearance): void {
    this.canvasEl.style.setProperty("--fish-body", appearance.bodyColor);
    // --fish-fin / --fish-line / --fish-detail / --fish-softness は
    // styles.css のどのルールも読んでいなかったので書くのをやめた。
    // 線画は黒・不透明・最前面の固定仕様なのでテーマ色へ連動させない。

    // ヒレの振り方に「元気さ」を出す。規模が大きくリンクが密なほど速く大きく振る。
    this.canvasEl.style.setProperty(
      "--fish-fin-duration",
      `${(6.4 - appearance.vitality * 3.4).toFixed(2)}s`,
    );
    this.canvasEl.style.setProperty(
      "--fish-fin-swing",
      `${(0.55 + appearance.vitality * 0.95).toFixed(2)}`,
    );

    const background = this.patternBackground(appearance);
    for (const element of this.patternEls) {
      element.style.background = background;
      // 模様PNG自体が完成形なので、量パラメータでは切らず薄めず全表示する。
      element.setCssStyles({
        opacity: "var(--fish-fill-opacity)",
        clipPath: "none",
      });
      element.style.filter = `blur(${appearance.boundarySoftness * 0.55}px)`;
      element.style.backgroundSize = this.patternSize(appearance);
    }
    this.canvasEl.dataset.patternType = appearance.patternType;
  }

  private patternBackground(appearance: FishAppearance): string {
    const colors = appearance.accentColors.length
      ? appearance.accentColors
      : [appearance.patternColor];
    const first = colors[0] ?? appearance.patternColor;
    const second = colors[1] ?? appearance.patternColor;
    const third = colors[2] ?? first;

    // 上位2グループの実比率で境目の位置が決まり、リンクの豊かさで境目のにじみ幅が決まる。
    // 旧実装は 49% / 51% の固定値で、どのヴォルトでも同じ見た目になっていた。
    const split = clamp(appearance.primaryShare, 0.12, 0.88) * 100;
    const blend = 2 + appearance.boundarySoftness * 26;

    if (appearance.patternType === "bicolor") {
      const from = Math.max(0, split - blend / 2);
      const to = Math.min(100, split + blend / 2);
      return `linear-gradient(105deg, ${first} 0 ${from.toFixed(1)}%, ${second} ${to.toFixed(1)}% 100%)`;
    }
    if (appearance.patternType === "marble") {
      return `conic-gradient(from 35deg at 55% 50%, ${first}, ${second}, ${third}, ${first})`;
    }
    if (appearance.patternType === "spots") {
      const spot = Math.round(7 + appearance.fragmentation * 9);
      return [
        `radial-gradient(circle at 28% 40%, ${first} 0 ${spot}%, transparent ${spot + 2}%)`,
        `radial-gradient(circle at 68% 58%, ${second} 0 ${spot - 1}%, transparent ${spot + 1}%)`,
        `radial-gradient(circle at 48% 76%, ${third} 0 ${spot - 2}%, transparent ${spot}%)`,
        `linear-gradient(110deg, ${appearance.patternColor}, ${first})`,
      ].join(", ");
    }
    return `linear-gradient(105deg, ${appearance.patternColor} 0%, ${first} ${split.toFixed(1)}%, ${second} 100%)`;
  }

  private patternSize(appearance: FishAppearance): string {
    if (appearance.patternType !== "spots") return "100% 100%";
    const scale = Math.round(
      94 - appearance.fragmentation * 38 - appearance.structureDetail * 12,
    );
    return `${scale}% ${scale}%`;
  }
}
