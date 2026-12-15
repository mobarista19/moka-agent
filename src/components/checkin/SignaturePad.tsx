"use client";
import { useCallback, useEffect, useRef } from "react";
import { Button } from "@/components/ui";

/** Virtual drawing space: the stored SVG path data uses these coordinates (viewBox 0 0 600 200). */
const W = 600;
const H = 200;
type Point = [number, number];

function toPath(strokes: Point[][]): string {
  return strokes
    .filter((s) => s.length > 0)
    .map((s) => {
      const pts = s.length === 1 ? [s[0]!, s[0]!] : s;
      return `M ${pts[0]![0]} ${pts[0]![1]} ` + pts.slice(1).map((p) => `L ${p[0]} ${p[1]}`).join(" ");
    })
    .join(" ");
}

/**
 * Finger / mouse signature box. Calls onChange with SVG path data (viewBox
 * "0 0 600 200"), or "" when empty.
 */
export default function SignaturePad({ onChange, label }: { onChange: (path: string) => void; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Point[][]>([]);
  const drawing = useRef(false);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = getComputedStyle(canvas).color;
    ctx.lineWidth = 2.5 * (canvas.width / W);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of strokes.current) {
      ctx.beginPath();
      s.forEach(([x, y], i) => {
        const px = (x / W) * canvas.width;
        const py = (y / H) * canvas.height;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      if (s.length === 1) ctx.lineTo((s[0]![0] / W) * canvas.width + 0.1, (s[0]![1] / H) * canvas.height);
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * ratio));
      canvas.height = Math.max(1, Math.round(rect.height * ratio));
      paint();
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [paint]);

  function point(e: React.PointerEvent<HTMLCanvasElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(W, Math.max(0, ((e.clientX - rect.left) / rect.width) * W));
    const y = Math.min(H, Math.max(0, ((e.clientY - rect.top) / rect.height) * H));
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    strokes.current.push([point(e)]);
    paint();
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    strokes.current[strokes.current.length - 1]!.push(point(e));
    paint();
  }
  function up() {
    if (!drawing.current) return;
    drawing.current = false;
    onChange(toPath(strokes.current));
  }
  function clear() {
    strokes.current = [];
    paint();
    onChange("");
  }

  return (
    <div className="ci-sig">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={label}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <div className="ci-sig-bar">
        <small>Sign inside the box with your finger or mouse.</small>
        <Button type="button" variant="outline" size="sm" onClick={clear}>
          Clear
        </Button>
      </div>
    </div>
  );
}
