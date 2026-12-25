import { NgFor, NgIf } from '@angular/common'; import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Chip, FtngBadgeComponent, FtngButtonComponent, FtngCardComponent, FtngFieldModule, FtngLinkComponent, FtngTooltipDirective, FtngTrackDirective } from '@failte/ds-angular';
// Not Material, so its tag is matched only by Angular's naming convention and marked guessed.
import { NgxSpinnerComponent } from 'ngx-spinner';
import { NoticeComponent } from './notice/notice.component';
import { SummaryComponent } from './summary/summary.component';

// Standalone component with an external template (templateUrl).
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [NgFor, NgIf, Chip, FtngBadgeComponent, FtngButtonComponent, FtngCardComponent, FtngFieldModule, FtngLinkComponent, FtngTooltipDirective, FtngTrackDirective, MatButtonModule, MatIconModule, NgxSpinnerComponent, NoticeComponent, SummaryComponent],
  templateUrl: './app.component.html',
  // Lets the template use the web component design system's tags, such as <failte-badge>.
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
})
export class AppComponent {
  ready = true;
  notices = ['statement'];
  formats = ['csv'];
  mode = 'summary';
  saveHint = 'Saves a copy you can finish later';
}
