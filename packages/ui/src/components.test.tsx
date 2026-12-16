// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConfirmHost, Dialog, Field, Input, Select, confirmDialog } from './components';
import { FilePicker, PasswordInput, RowMenu } from './extras';

afterEach(cleanup);

function DialogHarness() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Add user</button>
      {/* A new onClose on every render, as most callers pass one. */}
      <Dialog open={open} onClose={() => setOpen(false)} title="Add a user" description="They get an email with a temporary password."
        footer={<button type="button">Save</button>}>
        <input aria-label="First name" value={name} onChange={(e) => setName(e.target.value)} />
        <input aria-label="Email" />
      </Dialog>
    </>
  );
}

const tab = (shift = false) => fireEvent.keyDown(window, { key: 'Tab', shiftKey: shift });

describe('Dialog', () => {
  it('is named by its title and described by its description', () => {
    render(<DialogHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a user' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const described = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toBe('They get an email with a temporary password.');
  });

  it('starts on the first field and keeps focus there while typing', () => {
    render(<DialogHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
    const first = screen.getByLabelText('First name');
    expect(document.activeElement).toBe(first);
    fireEvent.change(first, { target: { value: 'Asha' } });
    fireEvent.change(first, { target: { value: 'Asha R' } });
    expect(document.activeElement).toBe(first);
  });

  it('keeps Tab inside the dialog, both ways', () => {
    render(<DialogHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
    const close = screen.getByRole('button', { name: 'Close' });
    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();
    tab();
    expect(document.activeElement).toBe(close);
    tab(true);
    expect(document.activeElement).toBe(save);
  });

  it('closes on Escape and gives focus back to the button that opened it', () => {
    render(<DialogHarness />);
    const opener = screen.getByRole('button', { name: 'Add user' });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('RowMenu', () => {
  const setup = () => {
    const edit = vi.fn();
    const remove = vi.fn();
    render(<RowMenu name="Asha Rao" items={[
      { label: 'Edit details', run: edit },
      { label: 'Send new password', run: vi.fn(), disabled: true },
      { label: 'Delete', run: remove, danger: true },
    ]} />);
    return { edit, remove, trigger: screen.getByRole('button', { name: 'Asha Rao: more' }) };
  };

  it('names the person, opens on the first item and moves with the arrow keys, skipping disabled items', () => {
    const { trigger } = setup();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    screen.getByRole('menu', { name: 'Asha Rao: actions' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Edit details' }));
    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Edit details' }));
    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Delete' }));
  });

  it('closes on Escape and returns focus to its button', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('runs the chosen item once and closes', () => {
    const { remove, edit } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Asha Rao: more' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(edit).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes when the page is clicked elsewhere', () => {
    const { trigger, edit } = setup();
    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(edit).not.toHaveBeenCalled();
  });
});

describe('Field', () => {
  const description = (el: HTMLElement) =>
    (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent).join(' ');

  it('names the field by its label alone and describes it with the hint', () => {
    render(<Field label="Email" required hint="Their sign-in name for the MobPilot app."><Input /></Field>);
    const email = screen.getByRole('textbox', { name: 'Email' });
    expect(description(email)).toBe('Their sign-in name for the MobPilot app.');
    expect(email.getAttribute('aria-invalid')).toBeNull();
  });

  it('leaves "(optional)" and the show-password button out of the name', () => {
    render(<><Field label="Phone"><Input /></Field><Field label="Password" required><PasswordInput /></Field></>);
    expect(screen.getByRole('textbox', { name: 'Phone' })).toBeTruthy();
    const password = document.querySelector('input[type="password"]') as HTMLInputElement;
    expect(document.getElementById(password.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Password');
    expect(screen.getByRole('button', { name: 'Show password' })).toBeTruthy();
  });

  it('describes the field with its error and marks it invalid', () => {
    render(<Field label="Status" error="Choose a status" hint="Shown in the list"><Select><option>Any</option></Select></Field>);
    const status = screen.getByRole('combobox', { name: 'Status' });
    expect(description(status)).toBe('Choose a status');
    expect(status.getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps a name the caller gives', () => {
    render(<Field label="Search"><Input aria-label="Search people" /></Field>);
    expect(screen.getByRole('textbox', { name: 'Search people' })).toBeTruthy();
  });
});

describe('ConfirmHost', () => {
  it('starts a danger confirm on Cancel, and any other confirm on its action', async () => {
    render(<ConfirmHost />);
    let answer: Promise<boolean> | undefined;
    act(() => { answer = confirmDialog({ title: 'Delete Asha Rao?', danger: true, confirmLabel: 'Delete' }); });
    expect(document.activeElement?.textContent).toBe('Cancel');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await expect(answer).resolves.toBe(false);

    act(() => { answer = confirmDialog({ title: 'Publish 4.1.0?', confirmLabel: 'Publish' }); });
    expect(document.activeElement?.textContent).toBe('Publish');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await expect(answer).resolves.toBe(true);
  });
});

describe('FilePicker', () => {
  it('has one control, a button named after the field', () => {
    const onFile = vi.fn();
    render(<FilePicker label="Installer" file={null} onFile={onFile} />);
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Choose file: Installer']);
    expect(document.querySelector('input[type="file"]')?.getAttribute('aria-hidden')).toBe('true');
  });
});
