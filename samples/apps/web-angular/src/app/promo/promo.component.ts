import { Component } from '@angular/core';
import { FtngCardComponent } from '@failte/ds-angular';

// Its template has a syntax error, so its instances are marked recovered.
@Component({
  selector: 'app-promo',
  standalone: true,
  imports: [FtngCardComponent],
  templateUrl: './promo.component.html',
})
export class PromoComponent {}
