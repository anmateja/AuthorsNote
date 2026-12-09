import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import App from './App';

// As when a new version has gone up and this tab asks for a file that's no longer there.
vi.mock('./pages/Metrics', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

const showAt = (url: string) => render(<MemoryRouter initialEntries={[url]}><App /></MemoryRouter>);

describe('pages that load as needed', () => {
  it('loads the page asked for', async () => {
    showAt('/settings');
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
  });

  it('offers a reload when a page can\'t be loaded, and keeps the top bar', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    showAt('/metrics');
    expect(await screen.findByText("This page couldn't be shown")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
  });
});
