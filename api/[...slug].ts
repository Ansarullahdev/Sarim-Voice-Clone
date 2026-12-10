import { jsonResponse } from '../server/vercelHelpers.ts';

function notFound() {
  return jsonResponse({ error: 'API route not found.' }, 404);
}

export async function GET() {
  return notFound();
}

export async function POST() {
  return notFound();
}

export async function PUT() {
  return notFound();
}

export async function PATCH() {
  return notFound();
}

export async function DELETE() {
  return notFound();
}
