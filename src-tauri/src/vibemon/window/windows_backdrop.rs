//! Clip only the system backdrop. The webview and its close button extend beyond the card.
use super::super::BackdropPathCommand;
use std::cell::RefCell;
use windows::{
    Graphics::{IGeometrySource2D, IGeometrySource2D_Impl},
    System::{DispatcherQueue, DispatcherQueueController},
    UI::Composition::{
        CompositionGeometricClip, CompositionPath, CompositionPathGeometry, Compositor, Desktop::DesktopWindowTarget,
        SpriteVisual,
    },
    Win32::{
        Foundation::{E_INVALIDARG, HWND},
        Graphics::{
            Direct2D::{
                Common::{D2D1_BEZIER_SEGMENT, D2D1_FIGURE_BEGIN_FILLED, D2D1_FIGURE_END_CLOSED},
                D2D1_FACTORY_TYPE_MULTI_THREADED, D2D1CreateFactory, ID2D1Factory, ID2D1Geometry,
            },
            Dwm::{DWMWA_USE_HOSTBACKDROPBRUSH, DwmSetWindowAttribute},
        },
        System::WinRT::{
            Composition::ICompositorDesktopInterop,
            CreateDispatcherQueueController, DQTAT_COM_NONE, DQTYPE_THREAD_CURRENT, DispatcherQueueOptions,
            Graphics::Direct2D::{IGeometrySource2DInterop, IGeometrySource2DInterop_Impl},
        },
    },
    core::{Error, Interface, Ref, Result, implement},
};
use windows_numerics::Vector2;
use windows_sys::Win32::{
    Foundation::{HWND as RawWindow, LPARAM, LRESULT, WPARAM},
    UI::{
        HiDpi::GetDpiForWindow,
        Shell::{DefSubclassProc, SetWindowSubclass},
        WindowsAndMessaging::{WM_DPICHANGED, WM_NCDESTROY},
    },
};

#[implement(IGeometrySource2D, IGeometrySource2DInterop)]
struct Outline(Vec<BackdropPathCommand>);

impl IGeometrySource2D_Impl for Outline_Impl {}

impl IGeometrySource2DInterop_Impl for Outline_Impl {
    fn GetGeometry(&self) -> Result<ID2D1Geometry> {
        let factory = unsafe { D2D1CreateFactory(D2D1_FACTORY_TYPE_MULTI_THREADED, None)? };
        geometry(&factory, &self.0)
    }

    fn TryGetGeometryUsingFactory(&self, factory: Ref<'_, ID2D1Factory>) -> Result<ID2D1Geometry> {
        geometry(factory.ok()?, &self.0)
    }
}

pub(in crate::vibemon::window) fn geometry(
    factory: &ID2D1Factory, commands: &[BackdropPathCommand],
) -> Result<ID2D1Geometry> {
    let point = |x: f64, y: f64| Vector2::new(x as f32, y as f32);
    // SAFETY: the sink and all segments stay live until Direct2D consumes them. Close reports invalid sequences.
    unsafe {
        let path = factory.CreatePathGeometry()?;
        let sink = path.Open()?;
        for command in commands {
            match *command {
                BackdropPathCommand::Move { x, y } => sink.BeginFigure(point(x, y), D2D1_FIGURE_BEGIN_FILLED),
                BackdropPathCommand::Line { x, y } => sink.AddLine(point(x, y)),
                BackdropPathCommand::Curve { control1_x, control1_y, control2_x, control2_y, x, y } => {
                    sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                        point1: point(control1_x, control1_y),
                        point2: point(control2_x, control2_y),
                        point3: point(x, y),
                    });
                }
                BackdropPathCommand::Close => sink.EndFigure(D2D1_FIGURE_END_CLOSED),
            }
        }
        sink.Close()?;
        path.cast()
    }
}

struct Backdrop {
    target: DesktopWindowTarget,
    visual: SpriteVisual,
    clip: CompositionGeometricClip,
    path: CompositionPathGeometry,
}

thread_local! {
    static QUEUE: RefCell<Option<DispatcherQueueController>> = const { RefCell::new(None) };
    static BUBBLE: RefCell<Option<Backdrop>> = const { RefCell::new(None) };
}

impl Backdrop {
    fn new(window: RawWindow) -> Result<Option<Self>> {
        // Windows 10 rejects the host brush attribute. Keep the SVG fill and input available there.
        let enabled = 1u32;
        if let Err(error) = unsafe {
            DwmSetWindowAttribute(
                HWND(window),
                DWMWA_USE_HOSTBACKDROPBRUSH,
                (&raw const enabled).cast(),
                size_of::<u32>() as u32,
            )
        } {
            if error.code() == E_INVALIDARG {
                log::warn!("Windows does not support a clipped host backdrop for the bubble: {error}");
                return Ok(None);
            }
            return Err(error);
        }
        // A Wry host may already own the UI thread's dispatcher.
        if let Err(error) = DispatcherQueue::GetForCurrentThread() {
            // A successful query with a null queue is projected as Error::empty().
            if error.code().is_err() {
                return Err(error);
            }
            let options = DispatcherQueueOptions {
                dwSize: size_of::<DispatcherQueueOptions>() as u32,
                threadType: DQTYPE_THREAD_CURRENT,
                apartmentType: DQTAT_COM_NONE,
            };
            let queue = unsafe { CreateDispatcherQueueController(options)? };
            QUEUE.set(Some(queue));
        }
        let compositor = Compositor::new()?;
        let desktop: ICompositorDesktopInterop = compositor.cast()?;
        // SAFETY: the bubble HWND is retained on its UI thread for the lifetime of the target.
        let target = unsafe { desktop.CreateDesktopWindowTarget(HWND(window), false)? };
        let visual = compositor.CreateSpriteVisual()?;
        visual.SetRelativeSizeAdjustment(Vector2::one())?;
        visual.SetBrush(&compositor.CreateHostBackdropBrush()?)?;
        let path = compositor.CreatePathGeometry()?;
        let clip = compositor.CreateGeometricClipWithGeometry(&path)?;
        visual.SetClip(&clip)?;
        let dpi = unsafe { GetDpiForWindow(window) };
        if dpi == 0 || unsafe { SetWindowSubclass(window, Some(changed), 1, 0) } == 0 {
            return Err(Error::from_thread());
        }
        let backdrop = Self { target, visual, clip, path };
        backdrop.scale(dpi)?;
        Ok(Some(backdrop))
    }

    fn scale(&self, dpi: u32) -> Result<()> {
        let scale = dpi as f32 / 96.;
        self.clip.SetScale(Vector2::new(scale, scale))
    }
}

unsafe extern "system" fn changed(
    window: RawWindow, message: u32, wparam: WPARAM, lparam: LPARAM, _: usize, _: usize,
) -> LRESULT {
    if message == WM_NCDESTROY {
        BUBBLE.set(None);
    } else if message == WM_DPICHANGED {
        BUBBLE.with_borrow(|state| {
            if let Some(backdrop) = state
                && let Err(error) = backdrop.scale((wparam & 0xffff) as u32)
            {
                log::error!("Could not scale bubble backdrop: {error}");
            }
        });
    }
    unsafe { DefSubclassProc(window, message, wparam, lparam) }
}

pub(super) fn apply(window: RawWindow, radius: Option<u32>, outline: Option<Vec<BackdropPathCommand>>) -> Result<()> {
    BUBBLE.with_borrow_mut(|state| {
        let Some(commands) = outline.filter(|_| radius != Some(0)) else {
            if let Some(backdrop) = state {
                backdrop.target.SetRoot(None)?;
            }
            return Ok(());
        };
        if state.is_none() {
            *state = Backdrop::new(window)?;
        }
        let Some(backdrop) = state else { return Ok(()) };
        let source: IGeometrySource2D = Outline(commands).into();
        backdrop.path.SetPath(&CompositionPath::Create(&source)?)?;
        backdrop.target.SetRoot(&backdrop.visual)
    })
}
