import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';

describe('AuriTolk End-to-End Design & Feature QA', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem(
      'auritolk:v1:settings',
      JSON.stringify({ onboardingCompleted: true, neutralTitles: true }),
    );
  });

  it('renders Voice Interpreter upright by default and toggles 180° tabletop flip only on opt-in', async () => {
    render(<App />);
    expect(await screen.findByText(/100% Offline On-Device/i)).toBeInTheDocument();
    expect(document.title).toBe('AuriTolk');

    fireEvent.click(screen.getAllByRole('button', { name: /Voice Interpreter/i })[0]!);
    const partnerPane = await screen.findByLabelText(/Other person display panel/i);
    expect(partnerPane.className).not.toContain('flipped');

    const flipBtn = screen.getByRole('button', { name: /Tabletop Flip 180°/i });
    fireEvent.click(flipBtn);
    expect(partnerPane.className).toContain('flipped');

    fireEvent.click(flipBtn);
    expect(partnerPane.className).not.toContain('flipped');
  });

  it('preserves live meeting captions across tab switches and resets cleanly after Stop & Save Vault', async () => {
    render(<App />);
    expect(await screen.findByText(/Live Bilingual Captions \(0\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /\+ Simulate Live Multilingual Turn/i }));
    expect(await screen.findByText(/Live Bilingual Captions \(1\)/i)).toBeInTheDocument();

    // Switch away to Offline Guides and back — unsaved live captions must NOT be lost
    fireEvent.click(screen.getAllByRole('button', { name: /Offline Guides/i })[0]!);
    expect(await screen.findByText(/100% Offline Tutorials & Help Center/i)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /Live Meeting/i })[0]!);
    expect(screen.getByText(/Live Bilingual Captions \(1\)/i)).toBeInTheDocument();

    // Stop & Save clears active draft and writes encrypted session into History
    fireEvent.click(screen.getByRole('button', { name: /Stop & Save Vault/i }));
    await waitFor(() => {
      expect(screen.getByText(/Live Bilingual Captions \(0\)/i)).toBeInTheDocument();
      expect(screen.getByText(/1 Encrypted Session\b/i)).toBeInTheDocument();
    });

    // Verify two-step Clean Delete safety confirmation in History
    fireEvent.click(screen.getAllByRole('button', { name: /History & Share/i })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: /Clean Delete Session/i }));
    expect(screen.getByText(/1 Encrypted Session\b/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Permanent Delete/i }));
    await waitFor(() => {
      expect(screen.getByText(/0 Encrypted Sessions/i)).toBeInTheDocument();
    });
  });

  it('keeps LAN Bridge off by default and enforces manual device approval', async () => {
    render(<App />);
    await screen.findByText(/100% Offline On-Device/i);

    fireEvent.click(screen.getAllByRole('button', { name: /LAN QR Bridge/i })[0]!);
    expect(await screen.findByText(/zero open network ports/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Enable Encrypted Bridge/i }));
    expect(
      await screen.findByRole('img', { name: /Ephemeral encrypted LAN pairing QR code/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Simulate Incoming Phone Pair Request/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Approve Device/i }));
    expect(await screen.findByText(/Paired: iPhone \/ Android Companion/i)).toBeInTheDocument();
  });

  it('enforces PBKDF2 App Lock PIN and verifies 0 B Wipe Everything in Models & Privacy', async () => {
    render(<App />);
    await screen.findByText(/100% Offline On-Device/i);

    fireEvent.click(screen.getAllByRole('button', { name: /Models & Privacy/i })[0]!);
    const pinInput = await screen.findByPlaceholderText(/Set 4\+ char PIN/i);
    fireEvent.change(pinInput, { target: { value: '2468' } });
    fireEvent.click(screen.getByRole('button', { name: /Enable Lock/i }));

    const lockNowBtn = await screen.findByRole('button', { name: /Lock App Now/i });
    fireEvent.click(lockNowBtn);

    const unlockInput = await screen.findByPlaceholderText(/Enter PIN/i);
    fireEvent.change(unlockInput, { target: { value: '0000' } });
    fireEvent.click(screen.getByRole('button', { name: /Unlock AuriTolk/i }));
    expect(await screen.findByText(/Incorrect PIN/i)).toBeInTheDocument();

    fireEvent.change(unlockInput, { target: { value: '2468' } });
    fireEvent.click(screen.getByRole('button', { name: /Unlock AuriTolk/i }));
    await waitFor(() => {
      expect(screen.queryByText(/AuriTolk Vault Locked/i)).not.toBeInTheDocument();
    });

    // Execute cryptographic Wipe Everything and confirm 0 B remaining
    fireEvent.click(screen.getByRole('button', { name: /Wipe Everything/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirm Cryptographic Wipe/i }));
    expect(await screen.findByText(/Verified: 0 B remaining/i)).toBeInTheDocument();
  });

  it('resets Onboarding Wizard back to Step 1 every time it is re-launched', async () => {
    render(<App />);
    await screen.findByText(/100% Offline On-Device/i);

    fireEvent.click(screen.getAllByRole('button', { name: /Offline Guides/i })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: /Re-Run First-Run Setup Wizard/i }));
    expect(await screen.findByText(/AuriTolk First-Run Setup \(1\/4\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Next Step/i }));
    expect(await screen.findByText(/AuriTolk First-Run Setup \(2\/4\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Back/i }));
    fireEvent.click(screen.getByRole('button', { name: /Skip for Now/i }));

    fireEvent.click(screen.getByRole('button', { name: /Re-Run First-Run Setup Wizard/i }));
    expect(await screen.findByText(/AuriTolk First-Run Setup \(1\/4\)/i)).toBeInTheDocument();
  });
});
