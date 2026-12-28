export interface DialogueChoice {
  id: string;
  label: string;
  tag?: string;
  tone?: 'risky' | 'clean';
}

export interface DialogueLine {
  speaker: string;
  text: string;
  choices?: [DialogueChoice, DialogueChoice];
}

export interface DialogueRequest {
  lines: DialogueLine[];
  onChoice?: (choiceId: string) => void;
  onComplete?: () => void;
}

/**
 * Lightweight, non-blocking bottom-center dialogue & branching choice card.
 * Advances on Enter / Space / Click; picks choices with [1] / [2] or click.
 */
export class DialogueOverlay {
  private readonly card: HTMLElement;
  private readonly speakerEl: HTMLElement;
  private readonly textEl: HTMLElement;
  private readonly choicesEl: HTMLElement;
  private readonly continueBtn: HTMLButtonElement;

  private activeReq: DialogueRequest | null = null;
  private lineIndex = 0;

  constructor() {
    this.card = document.getElementById('dialogue-card') as HTMLElement;
    this.speakerEl = document.getElementById('dlg-speaker') as HTMLElement;
    this.textEl = document.getElementById('dlg-text') as HTMLElement;
    this.choicesEl = document.getElementById('dlg-choices') as HTMLElement;
    this.continueBtn = document.getElementById('dlg-continue') as HTMLButtonElement;

    this.continueBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.advance();
    });
  }

  public isOpen(): boolean {
    return this.activeReq !== null;
  }

  public open(req: DialogueRequest): void {
    if (!req.lines || req.lines.length === 0) {
      req.onComplete?.();
      return;
    }
    this.activeReq = req;
    this.lineIndex = 0;
    this.card.classList.remove('hidden');
    this.renderCurrentLine();
  }

  public close(): void {
    this.activeReq = null;
    this.lineIndex = 0;
    this.card.classList.add('hidden');
    this.choicesEl.innerHTML = '';
  }

  public handleKeyDown(code: string): boolean {
    if (!this.activeReq) return false;
    const line = this.activeReq.lines[this.lineIndex];
    if (line?.choices) {
      if (code === 'Digit1' || code === 'Numpad1') {
        this.pickChoice(line.choices[0].id);
      } else if (code === 'Digit2' || code === 'Numpad2') {
        this.pickChoice(line.choices[1].id);
      }
      return true;
    }

    if (code === 'Enter' || code === 'Space' || code === 'Escape') {
      this.advance();
    }
    return true;
  }

  private pickChoice(choiceId: string): void {
    if (!this.activeReq) return;
    const req = this.activeReq;
    const line = req.lines[this.lineIndex];
    if (line) line.choices = undefined;
    req.onChoice?.(choiceId);
    this.advance();
  }

  private advance(): void {
    if (!this.activeReq) return;
    const line = this.activeReq.lines[this.lineIndex];
    if (line?.choices) return; // Require explicit choice pick

    if (this.lineIndex + 1 < this.activeReq.lines.length) {
      this.lineIndex += 1;
      this.renderCurrentLine();
      return;
    }

    const done = this.activeReq.onComplete;
    this.close();
    done?.();
  }

  private renderCurrentLine(): void {
    if (!this.activeReq) return;
    const line = this.activeReq.lines[this.lineIndex];
    this.speakerEl.textContent = line.speaker;
    this.textEl.textContent = line.text;

    if (line.choices) {
      this.continueBtn.classList.add('hidden');
      this.choicesEl.classList.remove('hidden');
      this.choicesEl.innerHTML = '';
      line.choices.forEach((choice, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `dlg-choice-btn ${choice.tone === 'risky' ? 'risky' : 'clean'}`;
        btn.innerHTML = `
          <span class="dlg-key">${idx + 1}</span>
          <span class="dlg-choice-copy">
            <strong>${choice.label}</strong>
            ${choice.tag ? `<span class="dlg-tag">${choice.tag}</span>` : ''}
          </span>
        `;
        btn.addEventListener('click', (e) => {
          (e.currentTarget as HTMLButtonElement).blur();
          if (!this.activeReq) return;
          const req = this.activeReq;
          // Clear choices so advance() proceeds cleanly
          line.choices = undefined;
          req.onChoice?.(choice.id);
          this.advance();
        });
        this.choicesEl.appendChild(btn);
      });
    } else {
      this.choicesEl.classList.add('hidden');
      this.choicesEl.innerHTML = '';
      this.continueBtn.classList.remove('hidden');
      this.continueBtn.textContent =
        this.lineIndex + 1 < this.activeReq.lines.length ? 'Next ▸' : 'Got it ▸';
    }
  }
}
