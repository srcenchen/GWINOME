// SPDX-License-Identifier: GPL-2.0-or-later
// Map the four device types to small, monochrome outlines at any DPI.
use gtk4::{self as gtk, prelude::*};
use std::f64::consts::{FRAC_PI_2 as Q, PI, TAU};
pub fn draw(key: &'static str, size: i32) -> gtk::DrawingArea {
    let area = gtk::DrawingArea::new();
    area.set_content_width(size);
    area.set_content_height(size);
    area.set_valign(gtk::Align::Center);
    area.set_halign(gtk::Align::Center);
    area.set_draw_func(move |w, c, a, b| {
        c.scale(a as f64 / 16., b as f64 / 16.);
        let color = w.style_context().color();
        c.set_source_rgb(
            color.red().into(),
            color.green().into(),
            color.blue().into(),
        );
        c.set_line_width(if size > 16 { 1.1 } else { 0.92 });
        c.set_line_cap(gtk::cairo::LineCap::Round);
        c.set_line_join(gtk::cairo::LineJoin::Round);
        let rounded = |x: f64, y: f64, w: f64, h: f64, r: f64| {
            c.new_sub_path();
            c.arc(x + w - r, y + r, r, -Q, 0.);
            c.arc(x + w - r, y + h - r, r, 0., Q);
            c.arc(x + r, y + h - r, r, Q, PI);
            c.arc(x + r, y + r, r, PI, PI + Q);
            c.close_path();
        };
        let line = |x, y, u, v| {
            c.move_to(x, y);
            c.line_to(u, v);
        };
        let circle = |x, y, r| {
            c.new_sub_path();
            c.arc(x, y, r, 0., TAU);
        };
        match key {
            "drive-harddisk-symbolic" => {
                rounded(2.5, 1.5, 11., 13., 1.5);
                circle(8., 7., 3.6);
                circle(8., 7., 0.7);
                line(8.3, 10.6, 5.6, 12.4);
                line(5.6, 12.4, 6.3, 10.4);
            }
            "video-display-symbolic" => {
                rounded(2., 3.5, 12.5, 9., 1.);
                line(1.5, 2., 1.5, 11.);
                line(0.5, 2., 1.5, 2.);
                circle(6.6, 8., 2.65);
                for y in [6., 8., 10.] {
                    line(11., y, 12.4, y);
                }
                line(4., 12.6, 4., 14.);
                line(6., 12.6, 6., 14.);
                line(8., 12.6, 8., 14.);
            }
            "memory-symbolic" => {
                rounded(1., 4., 14., 7.3, 1.);
                for x in [3., 6.75, 10.5] {
                    rounded(x, 6., 2.25, 3.25, 0.3);
                }
                for x in [2., 4., 6., 8., 10., 12., 14.] {
                    line(x, 11.3, x, 13.);
                }
            }
            "processor-symbolic" => {
                rounded(2.5, 2.5, 11., 11., 1.6);
                rounded(5., 5., 6., 6., 0.6);
                for x in [5., 8., 11.] {
                    line(x, 1., x, 2.5);
                    line(x, 13.5, x, 15.);
                    line(1., x, 2.5, x);
                    line(13.5, x, 15., x);
                }
            }
            "dialog-information-symbolic" => {
                circle(8., 8., 6.5);
                line(8., 7.3, 8., 11.);
                line(8., 5., 8., 5.2);
            }
            _ => {
                rounded(1., 2., 14., 9., 1.3);
                line(8., 11., 8., 14.);
                line(5., 14., 11., 14.);
            }
        }
        let _ = c.stroke();
    });
    area
}
