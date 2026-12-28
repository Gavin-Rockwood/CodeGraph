"Anything that moves the water."
abstract type Forcing end

"""
One harmonic constituent.
"""
struct Constituent{T<:Real} <: Forcing
    name::String
    speed::T
    amplitude::T
    phase::T
end

Base.@kwdef mutable struct Station
    name::String = "unnamed"
    datum::Float64 = 0.0
    constituents::Vector{Constituent{Float64}} = Constituent{Float64}[]
    cache::Dict{Float64,Float64} = Dict{Float64,Float64}()
end

@enum Unit meters feet

const Series = Vector{Float64}
