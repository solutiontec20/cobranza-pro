import { ImageOp, layoutLoanStatementImage } from '../calculations/loan-statement-image-layout';
import { LoanStatement } from '../calculations/loan-statement';

const FONT_FAMILY =
  'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function draw(context: CanvasRenderingContext2D, op: ImageOp): void {
  if (op.kind === 'circle') {
    context.fillStyle = op.color;
    context.beginPath();
    context.arc(op.x, op.y, op.radius, 0, Math.PI * 2);
    context.fill();
    return;
  }
  if (op.kind === 'rect') {
    context.fillStyle = op.color;
    // roundRect needs Safari 16+; older browsers fall back to square corners.
    if (op.radius && typeof context.roundRect === 'function') {
      context.beginPath();
      context.roundRect(op.x, op.y, op.width, op.height, op.radius);
      context.fill();
    } else {
      context.fillRect(op.x, op.y, op.width, op.height);
    }
    return;
  }
  context.font = `${op.font.weight} ${op.font.size}px ${FONT_FAMILY}`;
  context.fillStyle = op.color;
  context.textAlign = op.align;
  context.textBaseline = 'alphabetic';
  // maxWidth squeezes long names instead of letting them overlap the next column.
  context.fillText(op.text, op.x, op.y, op.maxWidth);
}

/** Draws the statement image from the model (always light theme, independent of the screen). */
export async function renderLoanStatementImage(statement: LoanStatement): Promise<Blob> {
  const layout = layoutLoanStatementImage(statement);
  await document.fonts?.ready;

  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Canvas 2D is not available.');
  }

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, layout.width, layout.height);
  for (const op of layout.ops) {
    draw(context, op);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The image could not be exported.'))),
      'image/png',
    );
  });
}
