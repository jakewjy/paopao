/**
 * 泡泡乒乓：上下两块球拍、左右弹墙的实时 1v1。
 *
 * 服务端按 30Hz 固定步长推进物理，客户端只负责渲染和上报球拍位置；
 * 本地/AI 模式复用同一套 stepPingPong，保证手感一致。
 */

export const PONG_WIDTH = 100;
export const PONG_HEIGHT = 70;
export const PONG_PADDLE_WIDTH = 24;
export const PONG_PADDLE_HEIGHT = 3.2;
export const PONG_BALL_RADIUS = 1.5;
export const PONG_WIN_SCORE = 7;
export const PONG_TICK_MS = 33;
export const PONG_PADDLE_SPEED = 145;
export const PONG_MAX_BOUNCE = 1.05;

export type PongSide = "black" | "white";
export type PongSideNumber = 1 | 2;

export type PingPongState = {
  ball: { x: number; y: number; vx: number; vy: number };
  /** 球拍中心的 x 坐标，范围 [PADDLE_WIDTH/2, WIDTH - PADDLE_WIDTH/2]。 */
  paddles: { black: number; white: number };
  /** 玩家希望球拍到的位置；服务端按最大速度追过去。 */
  targets: { black: number; white: number };
  score: { black: number; white: number };
  rally: number;
  tick: number;
  status: "playing" | "finished";
  winner: PongSideNumber | null;
  lastScorer: PongSideNumber | null;
};

export type PingPongStepResult = {
  state: PingPongState;
  scored: PongSideNumber | null;
  finished: boolean;
};

function clampPaddle(x: number): number {
  return Math.min(
    PONG_WIDTH - PONG_PADDLE_WIDTH / 2,
    Math.max(PONG_PADDLE_WIDTH / 2, x),
  );
}

export function pongSideNumber(side: PongSide): PongSideNumber {
  return side === "black" ? 1 : 2;
}

export function pongSideFromNumber(side: PongSideNumber): PongSide {
  return side === 1 ? "black" : "white";
}

export function otherPongSide(side: PongSide): PongSide {
  return side === "black" ? "white" : "black";
}

export function createPingPongState(): PingPongState {
  return {
    ball: {
      x: PONG_WIDTH / 2,
      y: PONG_HEIGHT / 2,
      vx: 0,
      vy: 0,
    },
    paddles: { black: PONG_WIDTH / 2, white: PONG_WIDTH / 2 },
    targets: { black: PONG_WIDTH / 2, white: PONG_WIDTH / 2 },
    score: { black: 0, white: 0 },
    rally: 0,
    tick: 0,
    status: "playing",
    winner: null,
    lastScorer: null,
  };
}

/** 发球：随机一点角度，避免每局完全一样。 */
export function servePingPong(
  state: PingPongState,
  direction: 1 | -1 = Math.random() < 0.5 ? 1 : -1,
): PingPongState {
  const angle = (Math.random() * 0.7 - 0.35) * Math.PI;
  const speed = 47;
  return {
    ...state,
    ball: {
      x: PONG_WIDTH / 2,
      y: PONG_HEIGHT / 2,
      vx: Math.sin(angle) * speed,
      vy: Math.cos(angle) * speed * direction,
    },
    paddles: { black: PONG_WIDTH / 2, white: PONG_WIDTH / 2 },
    targets: { black: PONG_WIDTH / 2, white: PONG_WIDTH / 2 },
    rally: 0,
    tick: 0,
  };
}

export function resetPingPong(): PingPongState {
  return servePingPong(createPingPongState());
}

export function setPongTarget(
  state: PingPongState,
  side: PongSide,
  x: number,
): PingPongState {
  if (state.status !== "playing") return state;
  const next = clampPaddle(Number.isFinite(x) ? x : PONG_WIDTH / 2);
  return {
    ...state,
    targets: { ...state.targets, [side]: next },
  };
}

function movePaddles(state: PingPongState, dt: number): PingPongState["paddles"] {
  const step = PONG_PADDLE_SPEED * dt;
  const move = (current: number, target: number) => {
    if (Math.abs(target - current) <= step) return target;
    return current + Math.sign(target - current) * step;
  };
  return {
    black: move(state.paddles.black, state.targets.black),
    white: move(state.paddles.white, state.targets.white),
  };
}

function bounceBall(
  state: PingPongState,
  paddleX: number,
  direction: 1 | -1,
): { vx: number; vy: number } {
  const offset = (state.ball.x - paddleX) / (PONG_PADDLE_WIDTH / 2);
  const clamped = Math.max(-1, Math.min(1, offset));
  const speed = Math.max(49, Math.hypot(state.ball.vx, state.ball.vy) + 1.8);
  const angle = clamped * 0.92;
  return {
    vx: Math.sin(angle) * speed,
    vy: Math.cos(angle) * speed * direction,
  };
}

/**
 * 推进一帧。dt 单位为秒。
 *
 * 球速最高约 70 单位/秒，30Hz 下单帧移动约 2.3 单位；
 * 这里再做 2 个子步，避免穿拍/穿墙。
 */
export function stepPingPong(
  input: PingPongState,
  dt: number,
  options: { randomness?: boolean } = {},
): PingPongStepResult {
  if (input.status !== "playing") {
    return { state: input, scored: null, finished: false };
  }
  let state: PingPongState = {
    ...input,
    paddles: movePaddles(input, dt),
    tick: input.tick + 1,
  };
  const substeps = 2;
  const step = dt / substeps;
  for (let index = 0; index < substeps; index += 1) {
    state = {
      ...state,
      ball: {
        ...state.ball,
        x: state.ball.x + state.ball.vx * step,
        y: state.ball.y + state.ball.vy * step,
      },
    };
    const { ball } = state;
    if (ball.x < PONG_BALL_RADIUS) {
      state = {
        ...state,
        ball: { ...ball, x: PONG_BALL_RADIUS, vx: Math.abs(ball.vx) },
      };
    } else if (ball.x > PONG_WIDTH - PONG_BALL_RADIUS) {
      state = {
        ...state,
        ball: {
          ...ball,
          x: PONG_WIDTH - PONG_BALL_RADIUS,
          vx: -Math.abs(ball.vx),
        },
      };
    }
    const topHit =
      state.ball.y >= 0 &&
      state.ball.y <= PONG_PADDLE_HEIGHT + PONG_BALL_RADIUS &&
      state.ball.vy < 0 &&
      Math.abs(state.ball.x - state.paddles.white) <=
        PONG_PADDLE_WIDTH / 2 + PONG_BALL_RADIUS;
    const bottomHit =
      state.ball.y <= PONG_HEIGHT &&
      state.ball.y >= PONG_HEIGHT - PONG_PADDLE_HEIGHT - PONG_BALL_RADIUS &&
      state.ball.vy > 0 &&
      Math.abs(state.ball.x - state.paddles.black) <=
        PONG_PADDLE_WIDTH / 2 + PONG_BALL_RADIUS;
    if (topHit) {
      const bounce = bounceBall(state, state.paddles.white, 1);
      state = {
        ...state,
        ball: {
          ...state.ball,
          y: PONG_PADDLE_HEIGHT + PONG_BALL_RADIUS,
          ...bounce,
        },
        rally: state.rally + 1,
      };
    } else if (bottomHit) {
      const bounce = bounceBall(state, state.paddles.black, -1);
      state = {
        ...state,
        ball: {
          ...state.ball,
          y: PONG_HEIGHT - PONG_PADDLE_HEIGHT - PONG_BALL_RADIUS,
          ...bounce,
        },
        rally: state.rally + 1,
      };
    }
  }

  let scored: PongSideNumber | null = null;
  if (state.ball.y < -PONG_BALL_RADIUS * 2) {
    scored = 1; // 白方（上方）失球，黑方得分。
  } else if (state.ball.y > PONG_HEIGHT + PONG_BALL_RADIUS * 2) {
    scored = 2;
  }
  if (scored) {
    const side = pongSideFromNumber(scored);
    const score = {
      ...state.score,
      [side]: state.score[side] + 1,
    };
    const finished = score[side] >= PONG_WIN_SCORE;
    const next = servePingPong(
      {
        ...state,
        score,
        status: finished ? "finished" : "playing",
        winner: finished ? scored : null,
        lastScorer: scored,
      },
      scored === 1 ? -1 : 1,
    );
    return { state: next, scored, finished };
  }
  return { state, scored: null, finished: false };
}

/** AI 目标：预判球的落点，留一点误差。 */
export function pongAiTarget(
  state: PingPongState,
  side: PongSide,
  level: "easy" | "normal" | "hard" = "normal",
): number {
  const isTop = side === "white";
  const paddleY = isTop
    ? PONG_PADDLE_HEIGHT
    : PONG_HEIGHT - PONG_PADDLE_HEIGHT;
  const vy = state.ball.vy;
  if ((isTop && vy >= 0) || (!isTop && vy <= 0)) {
    return PONG_WIDTH / 2;
  }
  const time = Math.abs((paddleY - state.ball.y) / vy);
  let x = state.ball.x + state.ball.vx * time;
  const span = PONG_WIDTH - PONG_BALL_RADIUS * 2;
  x = ((x - PONG_BALL_RADIUS) % (span * 2) + span * 2) % (span * 2);
  if (x > span) x = span * 2 - x;
  x += PONG_BALL_RADIUS;
  const error = level === "easy" ? 14 : level === "normal" ? 6 : 2;
  return clampPaddle(x + (Math.random() * 2 - 1) * error);
}
