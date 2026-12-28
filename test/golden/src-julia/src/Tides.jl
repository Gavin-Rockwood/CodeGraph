"""
Predict tides from harmonic constituents.
"""
module Tides

using LinearAlgebra

export Constituent, Station, height, fit, predict!

include("types.jl")
include("core.jl")

module Harmonics
using ..Tides: Constituent
include("sub/harmonics.jl")
export amplitude
end

end # module
