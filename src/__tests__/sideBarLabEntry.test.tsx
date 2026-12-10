// @vitest-environment jsdom
// Fase 2 do módulo próprio: entrada "Laboratório W/L" no menu, logo abaixo do Bear Bot Ultra 2.0 (premissa M5).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';

vi.mock('@/app/services/profileService', () => ({ updateUserProfile: vi.fn() }));
vi.mock('@/app/services/userService', () => ({ getUser: vi.fn(), logout: vi.fn() }));
vi.mock('@/app/(withSidebar)/profile/ProfileModal', () => ({ default: () => null }));
vi.mock('react-toastify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import Sidebar from '../app/(withSidebar)/components/SideBar';

afterEach(cleanup);

describe('menu lateral', () => {
  it.each(['user', 'admin'])('mostra "Laboratório W/L" para %s, abaixo do Bear Bot Ultra 2.0', (role) => {
    render(<Sidebar auth={{ role }} setAuth={() => {}}><div /></Sidebar>);
    const lab = screen.getAllByRole('link', { name: /Laboratório W\/L/ })[0];
    expect(lab.getAttribute('href')).toBe('/laboratorio-wl');
    const names = screen.getAllByRole('link').map(a => a.textContent?.trim());
    const ultra2 = names.findIndex(n => n?.includes('Bear Bot Ultra 2.0'));
    expect(names[ultra2 + 1]).toContain('Laboratório W/L');
  });
});
