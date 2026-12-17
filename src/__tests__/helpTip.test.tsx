// @vitest-environment jsdom
// O balão de ajuda perto da borda tem de caber na tela (no celular ele saía pela direita e era cortado).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import React from 'react';
import HelpTip from '../app/(withSidebar)/components/HelpTip';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('HelpTip', () => {
  it.each([['direita', 270, -112], ['esquerda', -40, 48], ['meio', 100, 0]])('na borda (%s) o balão desliza para dentro da tela', (_n, left, shift) => {
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(390);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left, width: 224 } as DOMRect);
    render(<HelpTip label="Janela" hint="texto" />);
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip', { hidden: true }).style.marginLeft).toBe(`${shift}px`);
  });
});
