import { Directive, Input } from '@angular/core';

// A directive: it adds a tooltip to any element. init asks whether to count it.
@Directive({
  selector: '[ftngTooltip]',
  standalone: true,
})
export class FtngTooltipDirective {
  @Input('ftngTooltip') text = '';
  @Input() tooltipPosition: 'top' | 'bottom' = 'top';
}
