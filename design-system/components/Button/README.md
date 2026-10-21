# Button

Text buttons for dialogs and placeholders; they squash on press and spring back.

- Props: `variant` `quiet` (default) · `primary` · `ghost` · `danger`; `size` `md` (30px) · `sm` (26px); `icon` (an Icon name); plus any button attribute.
- One `primary` per dialog, on the right, for the thing the dialog is for ("Import"). Primary is `active` (ink), never a hue — chrome never competes with content.
- Labels are the spec's exact wording, sentence case, with "…" when the action asks for more (Locate…, Choose…).
