import { Directive, Input } from '@angular/core';

// A directive that sends analytics events. It isn't part of the design system's UI, so the catalog ignores it.
@Directive({
  selector: '[ftngTrack]',
  standalone: true,
})
export class FtngTrackDirective {
  @Input('ftngTrack') event = '';
}
